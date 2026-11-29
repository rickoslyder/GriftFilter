------------------------ MODULE AnalysisJobLifecycle ------------------------
\* Models: convex/domain/analysisLifecycle.ts, convex/analysisJobs.ts, convex/jobProcessor.ts, convex/http.ts, analysis-worker/src/index.ts, analysis-worker/src/core.ts
\*
\* Formal concurrency model of GriftFilter's distributed YouTube video analysis pipeline:
\*   - Atomic CAS claim (claimNextQueuedJob / claimJobForVideo) separated from async worker HTTP dispatch
\*   - Dispatch failure handling (recordDispatchFailure) for network errors and worker 409 conflicts
\*   - Worker InFlightJobRegistry generation-aware slot tracking + TTL eviction
\*   - Stuck-job recovery cron (recoverStuckJobs -> resetStuckJob)
\*   - Async worker completions/failures + out-of-order / duplicate webhook callbacks
\*   - User resubmission of failed videos (submitVideo)
\*
\* Parameterized by Mode so each Buggy config isolates and proves a distinct real race:
\*   - AnalysisJobLifecycle_Fixed.cfg              (Mode = "fixed")                    -> PASSES all invariants
\*   - AnalysisJobLifecycle_Buggy.cfg              (Mode = "buggy_dup_webhook")        -> FAILS NoDuplicateAnalysis
\*   - AnalysisJobLifecycle_Buggy_StaleRevert.cfg  (Mode = "buggy_stale_stuck_revert") -> FAILS CompletedIsTerminal
\*   - AnalysisJobLifecycle_Buggy_WorkerDedup.cfg  (Mode = "buggy_worker_dedup")       -> FAILS ActiveGenerationBacked

EXTENDS Integers, FiniteSets

CONSTANTS
    Mode,            \* "fixed" | "buggy_dup_webhook" | "buggy_stale_stuck_revert" | "buggy_worker_dedup"
    MaxGen,          \* Upper bound on runGeneration (e.g., 3)
    MaxRecovery,     \* Stuck-job recovery budget (e.g., 2)
    MaxRetry         \* Dispatch retry budget (e.g., 2)

VARIABLES
    jobStatus,         \* "queued" | "processing" | "completed" | "failed"
    videoStatus,       \* "pending" | "analyzing" | "completed" | "failed"
    runGen,            \* Monotonic fencing token on analysisJobs (0..MaxGen)
    attempts,          \* Failure / recovery attempt counter
    isStuck,           \* TRUE once a processing run has exceeded STUCK_JOB_THRESHOLD_MS
    completedOnce,     \* Ghost latch: TRUE as soon as the job ever reaches "completed"
    analysisCount,     \* Number of analyses rows persisted for this video
    pendingDispatches, \* Set of claimed runGenerations awaiting HTTP POST /analyze-async
    dispatchFailed,    \* Set of runGenerations whose dispatch failed or got 409, awaiting recordDispatchFailure
    workerSlot,        \* Worker InFlightJobRegistry entry for this video: 0 (empty) or runGeneration (1..MaxGen)
    workerStale,       \* TRUE once current workerSlot has exceeded worker TTL
    activeWorkers,     \* Set of running worker execution generations (may include TTL-evicted hung workers)
    pendingStuck,      \* TRUE if stuck-monitor read job as stuck before mutating (buggy_stale_stuck_revert mode)
    webhooks           \* Set of emitted webhook messages [gen |-> g, ok |-> BOOLEAN] (retained for dup retries)

vars == <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
          analysisCount, pendingDispatches, dispatchFailed, workerSlot,
          workerStale, activeWorkers, pendingStuck, webhooks>>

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
    /\ pendingDispatches = {}
    /\ dispatchFailed = {}
    /\ workerSlot = 0
    /\ workerStale = FALSE
    /\ activeWorkers = {}
    /\ pendingStuck = FALSE
    /\ webhooks = {}

\* ---------------------------------------------------------------------------
\* STEP 1: ATOMIC CLAIM (claimNextQueuedJob / claimJobForVideo)
\* ---------------------------------------------------------------------------

Claim ==
    /\ jobStatus = "queued"
    /\ runGen < MaxGen
    /\ LET nextGen == runGen + 1 IN
        /\ jobStatus' = "processing"
        /\ videoStatus' = "analyzing"
        /\ runGen' = nextGen
        /\ isStuck' = FALSE
        /\ pendingDispatches' = pendingDispatches \cup {nextGen}
    /\ UNCHANGED <<attempts, completedOnce, analysisCount, dispatchFailed,
                   workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>

\* ---------------------------------------------------------------------------
\* STEP 2: ASYNC DISPATCH TO WORKER (analyzeVideo -> POST /analyze-async)
\* ---------------------------------------------------------------------------

\* Transcript fetch or HTTP transport failure before worker accepts
DispatchNetworkFail ==
    /\ \E g \in pendingDispatches :
        /\ pendingDispatches' = pendingDispatches \ {g}
        /\ dispatchFailed' = dispatchFailed \cup {g}
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>

\* Worker handles POST /analyze-async using InFlightJobRegistry.acquire(videoId, g)
DispatchToWorker ==
    /\ \E g \in pendingDispatches :
        IF workerSlot = 0
        THEN \* Slot free -> acquire and start execution
             /\ pendingDispatches' = pendingDispatches \ {g}
             /\ workerSlot' = g
             /\ workerStale' = FALSE
             /\ activeWorkers' = activeWorkers \cup {g}
             /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                            completedOnce, analysisCount, dispatchFailed, pendingStuck, webhooks>>
        ELSE IF workerSlot = g
        THEN \* True duplicate dispatch of same runGeneration -> idempotent 200 accepted
             /\ pendingDispatches' = pendingDispatches \ {g}
             /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                            completedOnce, analysisCount, dispatchFailed, workerSlot,
                            workerStale, activeWorkers, pendingStuck, webhooks>>
        ELSE \* Previous runGeneration still occupies workerSlot!
             IF Mode = "buggy_worker_dedup"
             THEN \* BUG (pre-fix): returns 200 accepted without running g or triggering 409 requeue!
                  /\ pendingDispatches' = pendingDispatches \ {g}
                  /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                                 completedOnce, analysisCount, dispatchFailed, workerSlot,
                                 workerStale, activeWorkers, pendingStuck, webhooks>>
             ELSE IF workerStale = TRUE
             THEN \* Fixed: stale previous slot exceeded TTL -> supersede/evict and run g
                  /\ pendingDispatches' = pendingDispatches \ {g}
                  /\ workerSlot' = g
                  /\ workerStale' = FALSE
                  /\ activeWorkers' = activeWorkers \cup {g}
                  /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                                 completedOnce, analysisCount, dispatchFailed, pendingStuck, webhooks>>
             ELSE \* Fixed: previous generation still active within TTL -> return 409 -> recordDispatchFailure
                  /\ pendingDispatches' = pendingDispatches \ {g}
                  /\ dispatchFailed' = dispatchFailed \cup {g}
                  /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck,
                                 completedOnce, analysisCount, workerSlot, workerStale,
                                 activeWorkers, pendingStuck, webhooks>>

\* Worker slot crosses TTL while an older execution is hung
MarkWorkerSlotStale ==
    /\ workerSlot /= 0
    /\ workerStale = FALSE
    /\ workerStale' = TRUE
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, pendingDispatches, dispatchFailed, workerSlot,
                   activeWorkers, pendingStuck, webhooks>>

\* Convex jobProcessor runs atomic recordDispatchFailure(videoId, runGeneration)
RecordDispatchFailure ==
    /\ \E g \in dispatchFailed :
        /\ dispatchFailed' = dispatchFailed \ {g}
        /\ IF jobStatus = "processing" /\ g = runGen
           THEN IF attempts < MaxRetry
                THEN /\ jobStatus' = "queued"
                     /\ videoStatus' = "pending"
                     /\ attempts' = attempts + 1
                     /\ isStuck' = FALSE
                     /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches,
                                    workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>
                ELSE /\ jobStatus' = "failed"
                     /\ videoStatus' = "failed"
                     /\ attempts' = attempts + 1
                     /\ isStuck' = FALSE
                     /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches,
                                    workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>
           ELSE \* Stale generation or job already moved on -> idempotent no-op
                UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                            analysisCount, pendingDispatches, workerSlot, workerStale,
                            activeWorkers, pendingStuck, webhooks>>

\* ---------------------------------------------------------------------------
\* STEP 3: STUCK-JOB DETECTION & RECOVERY (recoverStuckJobs -> resetStuckJob)
\* ---------------------------------------------------------------------------

\* A processing run crosses STUCK_JOB_THRESHOLD_MS
MarkStuck ==
    /\ jobStatus = "processing"
    /\ isStuck = FALSE
    /\ isStuck' = TRUE
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, completedOnce, analysisCount,
                   pendingDispatches, dispatchFailed, workerSlot, workerStale,
                   activeWorkers, pendingStuck, webhooks>>

\* Atomic resetStuckJob: re-checks jobStatus = "processing" /\ isStuck inside mutation
FixedRecoverStuck ==
    /\ Mode /= "buggy_stale_stuck_revert"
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
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches, dispatchFailed,
                   workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>

\* BUGGY (buggy_stale_stuck_revert): Step 1 - getStuckJobs observes stuck job before mutating
BuggyObserveStuck ==
    /\ Mode = "buggy_stale_stuck_revert"
    /\ jobStatus = "processing"
    /\ isStuck = TRUE
    /\ pendingStuck = FALSE
    /\ pendingStuck' = TRUE
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, pendingDispatches, dispatchFailed, workerSlot,
                   workerStale, activeWorkers, webhooks>>

\* BUGGY (buggy_stale_stuck_revert): Step 2 - blind resetStuckJob WITHOUT re-checking status!
BuggyBlindRecoverStuck ==
    /\ Mode = "buggy_stale_stuck_revert"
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
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches, dispatchFailed,
                   workerSlot, workerStale, activeWorkers, webhooks>>

\* ---------------------------------------------------------------------------
\* STEP 4: WORKER COMPLETION & WEBHOOK DELIVERY (with duplicate retries)
\* ---------------------------------------------------------------------------

\* Worker completes (or times out), emits webhook carrying its runGeneration,
\* and releases workerSlot ONLY if its generation still owns the slot.
WorkerEmitWebhook ==
    /\ \E w \in activeWorkers :
        /\ \E ok \in {TRUE, FALSE} :
            /\ activeWorkers' = activeWorkers \ {w}
            /\ webhooks' = webhooks \cup {[gen |-> w, ok |-> ok]}
            /\ IF workerSlot = w
               THEN /\ workerSlot' = 0
                    /\ workerStale' = FALSE
               ELSE UNCHANGED <<workerSlot, workerStale>>
    /\ UNCHANGED <<jobStatus, videoStatus, runGen, attempts, isStuck, completedOnce,
                   analysisCount, pendingDispatches, dispatchFailed, pendingStuck>>

\* Fixed atomic completeAnalysisRun / failAnalysisRun (strictly fenced by status = "processing" /\ gen = runGen)
FixedHandleWebhook ==
    /\ Mode /= "buggy_dup_webhook"
    /\ \E msg \in webhooks :
        IF jobStatus = "processing" /\ msg.gen = runGen
        THEN IF msg.ok
             THEN /\ jobStatus' = "completed"
                  /\ videoStatus' = "completed"
                  /\ completedOnce' = TRUE
                  /\ analysisCount' = analysisCount + 1
                  /\ isStuck' = FALSE
                  /\ UNCHANGED <<runGen, attempts, pendingDispatches, dispatchFailed,
                                 workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>
             ELSE /\ jobStatus' = "failed"
                  /\ videoStatus' = "failed"
                  /\ attempts' = attempts + 1
                  /\ isStuck' = FALSE
                  /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches,
                                 dispatchFailed, workerSlot, workerStale, activeWorkers,
                                 pendingStuck, webhooks>>
        ELSE \* Stale generation or already completed/failed -> idempotent no-op!
             UNCHANGED vars

\* BUGGY (buggy_dup_webhook): unfenced completion webhook inserts duplicate analyses on retry!
BuggyHandleDupWebhook ==
    /\ Mode = "buggy_dup_webhook"
    /\ \E msg \in webhooks :
        IF msg.ok
        THEN /\ jobStatus' = "completed"
             /\ videoStatus' = "completed"
             /\ completedOnce' = TRUE
             /\ analysisCount' = analysisCount + 1
             /\ isStuck' = FALSE
             /\ UNCHANGED <<runGen, attempts, pendingDispatches, dispatchFailed,
                            workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>
        ELSE IF jobStatus = "processing" /\ msg.gen = runGen
             THEN /\ jobStatus' = "failed"
                  /\ videoStatus' = "failed"
                  /\ attempts' = attempts + 1
                  /\ isStuck' = FALSE
                  /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches,
                                 dispatchFailed, workerSlot, workerStale, activeWorkers,
                                 pendingStuck, webhooks>>
             ELSE UNCHANGED vars

\* User resubmits a failed video (submitVideo -> reconcileExistingVideoJob)
ResubmitFailed ==
    /\ jobStatus = "failed"
    /\ runGen < MaxGen
    /\ jobStatus' = "queued"
    /\ videoStatus' = "pending"
    /\ attempts' = 0
    /\ isStuck' = FALSE
    /\ UNCHANGED <<runGen, completedOnce, analysisCount, pendingDispatches, dispatchFailed,
                   workerSlot, workerStale, activeWorkers, pendingStuck, webhooks>>

Next ==
    \/ Claim
    \/ DispatchNetworkFail
    \/ DispatchToWorker
    \/ MarkWorkerSlotStale
    \/ RecordDispatchFailure
    \/ MarkStuck
    \/ FixedRecoverStuck
    \/ BuggyObserveStuck
    \/ BuggyBlindRecoverStuck
    \/ WorkerEmitWebhook
    \/ FixedHandleWebhook
    \/ BuggyHandleDupWebhook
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
    /\ pendingDispatches \subseteq 1..MaxGen
    /\ dispatchFailed \subseteq 1..MaxGen
    /\ workerSlot \in 0..MaxGen
    /\ workerStale \in BOOLEAN
    /\ activeWorkers \subseteq 1..MaxGen
    /\ pendingStuck \in BOOLEAN
    /\ webhooks \subseteq [gen : 1..MaxGen, ok : BOOLEAN]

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

\* Worker InFlightJobRegistry slot always points to a live active execution
WorkerSlotMatchesActive ==
    (workerSlot /= 0) => (workerSlot \in activeWorkers)

\* Every processing runGeneration is backed by pending dispatch, dispatch-failure recovery,
\* a live worker execution, or an emitted webhook (no silent drop on worker dedup conflict!)
ActiveGenerationBacked ==
    (jobStatus = "processing") =>
        ( \/ runGen \in pendingDispatches
          \/ runGen \in dispatchFailed
          \/ runGen \in activeWorkers
          \/ (\E msg \in webhooks : msg.gen = runGen) )

=============================================================================
