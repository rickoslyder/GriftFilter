------------------------ MODULE AnalysisJobLifecycle ------------------------
\* Models: convex/domain/analysisLifecycle.ts, convex/analysisJobs.ts, convex/jobProcessor.ts, convex/http.ts, analysis-worker/src/index.ts
\*
\* Formal concurrency model of GriftFilter's distributed YouTube video analysis pipeline:
\*   - Overlapping cron ticks (processNextJob) and manual triggers (triggerAnalysis)
\*   - Stuck-job recovery cron (recoverStuckJobs -> resetStuckJob)
\*   - Async external worker executions + out-of-order / duplicate / delayed webhook callbacks
\*   - User resubmission of failed videos (submitVideo)
\*
\* Compare:
\*   - AnalysisJobLifecycle_Fixed.cfg : atomic CAS claim, runGeneration fencing,
\*       inside-mutation stuck-check, single-tx atomic webhook commit -> PASSES TLC.
\*   - AnalysisJobLifecycle_Buggy.cfg : reproduces pre-hardening TOCTOU double-claim,
\*       unguarded resetStuckJob, and unfenced webhook commit/fail -> FAILS TLC.

EXTENDS Integers, FiniteSets

CONSTANTS
    Mode,            \* "fixed" or "buggy"
    MaxGen,          \* Upper bound on runGeneration / dispatch generations (e.g., 3)
    MaxRecovery      \* Recovery budget (e.g., 2)

VARIABLES
    jobStatus,       \* "queued" | "processing" | "completed" | "failed"
    videoStatus,     \* "pending" | "analyzing" | "completed" | "failed"
    runGen,          \* Monotonic fencing token on analysisJobs (0..MaxGen)
    attempts,        \* Failure / recovery attempt counter
    isStuck,         \* TRUE once a processing run has exceeded STUCK_JOB_THRESHOLD_MS
    completedOnce,   \* Ghost latch: TRUE as soon as the job ever reaches "completed"
    analysisCount,   \* Number of analyses rows persisted for this video
    activeWorkers,   \* Set of active worker records [gen |-> g, id |-> wid]
    nextWorkerId,    \* Unique worker invocation id counter
    pendingClaim,    \* Number of dispatchers that read "queued" in buggy TOCTOU mode
    pendingStuck,    \* TRUE if stuck-monitor read this job as stuck before mutating (buggy mode)
    webhooks         \* Set of in-flight webhook messages [gen |-> g, ok |-> BOOLEAN]

vars == <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
          analysisCount, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>

JobStatuses == {"queued", "processing", "completed", "failed"}
VideoStatuses == {"pending", "analyzing", "completed", "failed"}

Init ==
    /\ jobStatus = "queued"
    /\ videoStatus = "pending"
    /\ runGen = 0
    /\ attempts = 0
    /\ isStuck = FALSE
    /\ completedOnce = FALSE
    /\ analysisCount = 0
    /\ activeWorkers = {}
    /\ nextWorkerId = 1
    /\ pendingClaim = 0
    /\ pendingStuck = FALSE
    /\ webhooks = {}

\* ---------------------------------------------------------------------------
\* FIXED PROTOCOL ACTIONS (atomic Convex mutations + runGeneration fencing)
\* ---------------------------------------------------------------------------

\* Atomic claimNextQueuedJob / claimJobForVideo
FixedClaim ==
    /\ Mode = "fixed"
    /\ jobStatus = "queued"
    /\ runGen < MaxGen
    /\ nextWorkerId <= MaxGen + 1
    /\ LET nextGen == runGen + 1 IN
        /\ jobStatus' = "processing"
        /\ videoStatus' = "analyzing"
        /\ runGen' = nextGen
        /\ isStuck' = FALSE
        /\ activeWorkers' = activeWorkers \cup {[gen |-> nextGen, id |-> nextWorkerId]}
        /\ nextWorkerId' = nextWorkerId + 1
    /\ UNCHANGED <<attempts, completedOnce, analysisCount, pendingClaim, pendingStuck, webhooks>>

\* A processing run crosses STUCK_JOB_THRESHOLD_MS
MarkStuck ==
    /\ jobStatus = "processing"
    /\ isStuck = FALSE
    /\ isStuck' = TRUE
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, completedOnce,
                   analysisCount, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>

\* Atomic resetStuckJob: re-checks jobStatus = "processing" /\ isStuck inside mutation
\* and updates jobStatus + videoStatus together in one transaction.
FixedRecoverStuck ==
    /\ Mode = "fixed"
    /\ jobStatus = "processing"
    /\ isStuck = TRUE
    /\ LET nextAttempts == attempts + 1 IN
        IF nextAttempts > MaxRecovery
        THEN /\ jobStatus' = "failed"
             /\ videoStatus' = "failed"
             /\ attempts' = nextAttempts
             /\ isStuck' = FALSE
        ELSE /\ jobStatus' = "queued"
             /\ videoStatus' = "pending"
             /\ attempts' = nextAttempts
             /\ isStuck' = FALSE
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, activeWorkers,
                   nextWorkerId, pendingClaim, pendingStuck, webhooks>>

\* Worker finishes (success or failure) and emits an async webhook carrying its runGeneration
WorkerEmitWebhook ==
    /\ \E w \in activeWorkers :
        /\ \E ok \in {TRUE, FALSE} :
            /\ activeWorkers' = activeWorkers \ {w}
            /\ webhooks' = webhooks \cup {[gen |-> w.gen, ok |-> ok]}
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                   completedOnce, analysisCount, nextWorkerId, pendingClaim, pendingStuck>>

\* Network / worker retry can deliver a duplicate of an already-emitted webhook
\* (modeled by NOT removing msg from `webhooks` on delivery!)

\* Fixed atomic completeAnalysisRun / failAnalysisRun (fenced by status = "processing" /\ gen = runGen)
FixedHandleWebhook ==
    /\ Mode = "fixed"
    /\ \E msg \in webhooks :
        IF jobStatus = "processing" /\ msg.gen = runGen
        THEN IF msg.ok
             THEN /\ jobStatus' = "completed"
                  /\ videoStatus' = "completed"
                  /\ completedOnce' = TRUE
                  /\ analysisCount' = analysisCount + 1
                  /\ isStuck' = FALSE
                  /\ UNCHANGED <<runGen, attempts, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>
             ELSE /\ jobStatus' = "failed"
                  /\ videoStatus' = "failed"
                  /\ attempts' = attempts + 1
                  /\ isStuck' = FALSE
                  /\ UNCHANGED <<runGen, completedOnce, analysisCount, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>
        ELSE \* Stale generation or already completed/failed -> idempotent no-op!
             UNCHANGED vars

\* User resubmits a failed video (submitVideo -> reconcileExistingVideoJob)
ResubmitFailed ==
    /\ jobStatus = "failed"
    /\ runGen < MaxGen
    /\ jobStatus' = "queued"
    /\ videoStatus' = "pending"
    /\ attempts' = 0
    /\ isStuck' = FALSE
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, activeWorkers,
                   nextWorkerId, pendingClaim, pendingStuck, webhooks>>

\* ---------------------------------------------------------------------------
\* BUGGY PRE-HARDENING PROTOCOL ACTIONS (reproduces real races)
\* ---------------------------------------------------------------------------

\* Buggy TOCTOU Step 1: getNextQueuedJob query observes "queued" without claiming
BuggyObserveQueued ==
    /\ Mode = "buggy"
    /\ jobStatus = "queued"
    /\ pendingClaim < 2
    /\ pendingClaim' = pendingClaim + 1
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, activeWorkers, nextWorkerId, pendingStuck, webhooks>>

\* Buggy TOCTOU Step 2: unguarded markJobStarted blindly patches "processing" and spawns worker
BuggyBlindStart ==
    /\ Mode = "buggy"
    /\ pendingClaim > 0
    /\ runGen < MaxGen
    /\ nextWorkerId <= MaxGen + 1
    /\ pendingClaim' = pendingClaim - 1
    /\ jobStatus' = "processing"
    /\ videoStatus' = "analyzing"
    /\ runGen' = runGen + 1
    /\ isStuck' = FALSE
    /\ activeWorkers' = activeWorkers \cup {[gen |-> runGen + 1, id |-> nextWorkerId]}
    /\ nextWorkerId' = nextWorkerId + 1
    /\ UNCHANGED <<attempts, completedOnce, analysisCount, pendingStuck, webhooks>>

\* Buggy stuck recovery Step 1: getStuckJobs query observes stuck job
BuggyObserveStuck ==
    /\ Mode = "buggy"
    /\ jobStatus = "processing"
    /\ isStuck = TRUE
    /\ pendingStuck = FALSE
    /\ pendingStuck' = TRUE
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, activeWorkers, nextWorkerId, pendingClaim, webhooks>>

\* Buggy stuck recovery Step 2: unguarded resetStuckJob runs WITHOUT re-checking status!
BuggyBlindRecoverStuck ==
    /\ Mode = "buggy"
    /\ pendingStuck = TRUE
    /\ pendingStuck' = FALSE
    /\ LET nextAttempts == attempts + 1 IN
        IF nextAttempts > MaxRecovery
        THEN /\ jobStatus' = "failed"
             /\ videoStatus' = "failed"
             /\ attempts' = nextAttempts
             /\ isStuck' = FALSE
        ELSE /\ jobStatus' = "queued"
             /\ videoStatus' = "pending"
             /\ attempts' = nextAttempts
             /\ isStuck' = FALSE
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, activeWorkers, nextWorkerId, pendingClaim, webhooks>>

\* Buggy unfenced webhook handler: ignores runGen and does not guard completed status!
BuggyHandleWebhook ==
    /\ Mode = "buggy"
    /\ \E msg \in webhooks :
        IF msg.ok
        THEN /\ jobStatus' = "completed"
             /\ videoStatus' = "completed"
             /\ completedOnce' = TRUE
             /\ analysisCount' = analysisCount + 1
             /\ isStuck' = FALSE
             /\ UNCHANGED <<runGen, attempts, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>
        ELSE /\ jobStatus' = "failed"
             /\ videoStatus' = "failed"
             /\ attempts' = attempts + 1
             /\ isStuck' = FALSE
             /\ UNCHANGED <<runGen, completedOnce, analysisCount, activeWorkers, nextWorkerId, pendingClaim, pendingStuck, webhooks>>

Next ==
    \/ FixedClaim
    \/ FixedRecoverStuck
    \/ FixedHandleWebhook
    \/ BuggyObserveQueued
    \/ BuggyBlindStart
    \/ BuggyObserveStuck
    \/ BuggyBlindRecoverStuck
    \/ BuggyHandleWebhook
    \/ MarkStuck
    \/ WorkerEmitWebhook
    \/ ResubmitFailed

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------------------
\* SAFETY INVARIANTS
\* ---------------------------------------------------------------------------

TypeOK ==
    /\ jobStatus \in JobStatuses
    /\ videoStatus \in VideoStatuses
    /\ runGen \in 0..MaxGen
    /\ attempts >= 0
    /\ isStuck \in BOOLEAN
    /\ completedOnce \in BOOLEAN
    /\ analysisCount >= 0

\* Once completed, neither stale webhooks nor late stuck-job recovery may revert status
CompletedIsTerminal ==
    completedOnce => (jobStatus = "completed" /\ videoStatus = "completed")

\* Duplicate or competing webhooks may NEVER create >1 analysis record for one video
NoDuplicateAnalysis ==
    analysisCount <= 1

\* Video and Job statuses always stay in coherent synchronized pairs
VideoJobStatusCoherence ==
    <<jobStatus, videoStatus>> \in {
        <<"queued", "pending">>,
        <<"processing", "analyzing">>,
        <<"completed", "completed">>,
        <<"failed", "failed">>
    }

\* Completion state and persisted analysis row stay strictly consistent
AnalysisMatchesCompletion ==
    (jobStatus = "completed") <=> (analysisCount = 1)

\* No two distinct workers ever share the same runGeneration
UniqueGenerationPerWorker ==
    \A w1, w2 \in activeWorkers : (w1.gen = w2.gen) => (w1.id = w2.id)

=============================================================================
