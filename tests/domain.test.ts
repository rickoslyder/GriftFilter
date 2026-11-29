import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  JOB_STATUSES,
  STUCK_JOB_THRESHOLD_MS,
  MAX_RETRY_ATTEMPTS,
  MAX_RECOVERY_ATTEMPTS,
  SCORE_BANDS,
} from "../convex/domain/constants";
import {
  AUTOMATED_JOB_EVENTS,
  JOB_TRANSITION_TABLE,
  lookupJobTransition,
  projectVideoStatusForStep,
  decideClaimJob,
  decideWebhookCompletion,
  decideWebhookFailure,
  decideDispatchFailure,
  decideStuckJobRecovery,
  decideSubmitExistingVideo,
  decideChannelJobClaim,
  decideLegacyStatusUpdate,
  parseWebhookRunGeneration,
  extractYouTubeId,
  constantTimeEqual,
  sanitizeWebhookNuggets,
  sanitizeWebhookExtractorOutput,
} from "../convex/domain/analysisLifecycle";
import {
  clampScore,
  clampUnitInterval,
  classifyScoreBand,
  classifyDeceptionTier,
  classifyTrustRating,
  formatTrustRatingLabel,
  CONTENT_VERDICT_MATRIX,
  lookupContentVerdict,
  classifyContentVerdict,
  computeSubstanceTrend,
  extractTopRepeatedPhrases,
  computeChannelMetrics,
  categorizeNugget,
} from "../convex/domain/scoring";
import { safeJsonParse, parseJsonArray, parseJsonObject } from "../convex/domain/json";

describe("Domain: Analysis Lifecycle Finite State Machine", () => {
  it("defines a total, unique 4x8=32 transition matrix with strictly terminal completed state", () => {
    assert.equal(JOB_TRANSITION_TABLE.length, JOB_STATUSES.length * AUTOMATED_JOB_EVENTS.length);
    for (const status of JOB_STATUSES) {
      for (const event of AUTOMATED_JOB_EVENTS) {
        const rule = lookupJobTransition(status, event);
        assert.equal(rule.from, status);
        assert.equal(rule.event, event);
        if (status === "completed") {
          assert.equal(rule.allowed, false, `completed must reject automated event ${event}`);
          assert.equal(rule.nextJobStatus, "completed");
          assert.equal(rule.nextVideoStatus, "completed");
        }
        if (rule.allowed && rule.nextJobStatus === "queued") {
          assert.equal(rule.clearStartedAt, true, `requeue on (${status}, ${event}) must clear startedAt`);
        }
      }
    }
  });

  it("projects step-aware video statuses coherently", () => {
    assert.equal(projectVideoStatusForStep("queued"), "pending");
    assert.equal(projectVideoStatusForStep("processing", "fetching_transcript"), "fetching_transcript");
    assert.equal(projectVideoStatusForStep("processing", "running_critic"), "analyzing");
    assert.equal(projectVideoStatusForStep("completed"), "completed");
    assert.equal(projectVideoStatusForStep("failed"), "failed");
  });

  it("enforces atomic claim & monotonic runGeneration", () => {
    const claim1 = decideClaimJob({ status: "queued", attempts: 0, runGeneration: 0 });
    assert.equal(claim1.allowed, true);
    if (claim1.allowed) {
      assert.equal(claim1.nextJobStatus, "processing");
      assert.equal(claim1.nextVideoStatus, "analyzing");
      assert.equal(claim1.nextRunGeneration, 1);
    }

    assert.equal(decideClaimJob({ status: "processing", attempts: 0, runGeneration: 1 }).allowed, false);
    assert.equal(decideClaimJob({ status: "completed", attempts: 0, runGeneration: 1 }).allowed, false);
    assert.equal(decideClaimJob({ status: "failed", attempts: 1, runGeneration: 1 }).allowed, false);
  });

  it("fences webhook completion & failure against stale runGeneration and duplicate delivery", () => {
    // Valid matching generation commits
    const ok = decideWebhookCompletion({ status: "processing", attempts: 0, runGeneration: 2 }, 2);
    assert.equal(ok.action, "commit");

    // Strict fencing: omitted runGeneration MUST be rejected whenever job.runGeneration is set
    const missingGenOnFencedJob = decideWebhookCompletion(
      { status: "processing", attempts: 0, runGeneration: 2 },
      undefined
    );
    assert.equal(missingGenOnFencedJob.action, "reject_stale_generation");

    const missingGenFailOnFencedJob = decideWebhookFailure(
      { status: "processing", attempts: 0, runGeneration: 2 },
      undefined
    );
    assert.equal(missingGenFailOnFencedJob.action, "reject_stale_generation");

    const missingGenDispatchOnFencedJob = decideDispatchFailure(
      { status: "processing", attempts: 0, runGeneration: 2 },
      { incomingRunGeneration: undefined, allowRetry: true }
    );
    assert.equal(missingGenDispatchOnFencedJob.action, "noop");

    // Pre-migration legacy jobs (job.runGeneration === undefined) still accept legacy webhooks
    const legacy = decideWebhookCompletion({ status: "processing", attempts: 0 }, undefined);
    assert.equal(legacy.action, "commit");

    // Webhook HTTP runGeneration parser strictly validates non-negative integers
    assert.deepEqual(parseWebhookRunGeneration({}), { valid: true, value: undefined });
    assert.deepEqual(parseWebhookRunGeneration({ runGeneration: undefined }), {
      valid: true,
      value: undefined,
    });
    assert.deepEqual(parseWebhookRunGeneration({ runGeneration: 0 }), { valid: true, value: 0 });
    assert.deepEqual(parseWebhookRunGeneration({ runGeneration: 4 }), { valid: true, value: 4 });
    for (const bad of [
      "2",
      -1,
      1.5,
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      {},
      [],
    ]) {
      const parsed = parseWebhookRunGeneration({ runGeneration: bad });
      assert.equal(parsed.valid, false, `Expected invalid runGeneration for ${String(bad)}`);
    }

    // Stale generation from old worker is rejected
    const staleComplete = decideWebhookCompletion({ status: "processing", attempts: 1, runGeneration: 2 }, 1);
    assert.equal(staleComplete.action, "reject_stale_generation");

    // Duplicate completion on already-completed job is idempotently ignored
    const dup = decideWebhookCompletion({ status: "completed", attempts: 0, runGeneration: 2 }, 2);
    assert.equal(dup.action, "ignore_already_completed");

    // Stale failure webhook NEVER overwrites a completed video
    const staleFailAfterComplete = decideWebhookFailure(
      { status: "completed", attempts: 0, runGeneration: 2 },
      1
    );
    assert.equal(staleFailAfterComplete.action, "ignore_already_completed");

    // Stale failure webhook NEVER kills a newer processing run
    const staleFailDuringNewRun = decideWebhookFailure(
      { status: "processing", attempts: 1, runGeneration: 2 },
      1
    );
    assert.equal(staleFailDuringNewRun.action, "reject_stale_generation");

    // Valid failure increments attempts
    const validFail = decideWebhookFailure({ status: "processing", attempts: 1, runGeneration: 2 }, 2);
    assert.equal(validFail.action, "mark_failed");
    if (validFail.action === "mark_failed") {
      assert.equal(validFail.nextAttempts, 2);
    }
  });

  it("handles dispatch failure retries with fresh attempt accounting and clears startedAt", () => {
    const retry = decideDispatchFailure(
      { status: "processing", attempts: MAX_RETRY_ATTEMPTS - 1, runGeneration: 1 },
      { incomingRunGeneration: 1, allowRetry: true }
    );
    assert.equal(retry.action, "requeue");
    if (retry.action === "requeue") {
      assert.equal(retry.clearStartedAt, true);
      assert.equal(retry.nextAttempts, MAX_RETRY_ATTEMPTS);
    }

    const exhausted = decideDispatchFailure(
      { status: "processing", attempts: MAX_RETRY_ATTEMPTS, runGeneration: 1 },
      { incomingRunGeneration: 1, allowRetry: true }
    );
    assert.equal(exhausted.action, "mark_failed");

    const staleDispatch = decideDispatchFailure(
      { status: "processing", attempts: 0, runGeneration: 2 },
      { incomingRunGeneration: 1, allowRetry: true }
    );
    assert.equal(staleDispatch.action, "noop");
  });

  it("re-verifies stuck threshold and status inside stuck-job recovery", () => {
    const now = 1_000_000_000;
    // Completed job is NEVER reverted by late stuck recovery
    assert.equal(
      decideStuckJobRecovery({ status: "completed", attempts: 0, startedAt: 0 }, now).action,
      "noop"
    );
    // Freshly started job is not stuck
    assert.equal(
      decideStuckJobRecovery(
        { status: "processing", attempts: 0, startedAt: now - STUCK_JOB_THRESHOLD_MS },
        now
      ).action,
      "noop"
    );
    // Exceeds threshold with recovery budget left -> requeued
    const requeued = decideStuckJobRecovery(
      { status: "processing", attempts: 0, startedAt: now - STUCK_JOB_THRESHOLD_MS - 1 },
      now
    );
    assert.equal(requeued.action, "requeued");
    if (requeued.action === "requeued") {
      assert.equal(requeued.clearStartedAt, true);
      assert.equal(requeued.nextAttempts, 1);
    }
    // Exceeds recovery budget -> marked_failed
    const permFail = decideStuckJobRecovery(
      {
        status: "processing",
        attempts: MAX_RECOVERY_ATTEMPTS,
        startedAt: now - STUCK_JOB_THRESHOLD_MS - 1,
      },
      now
    );
    assert.equal(permFail.action, "marked_failed");
  });

  it("reconciles existing video submissions without re-queuing completed videos", () => {
    assert.equal(decideSubmitExistingVideo("completed", null).action, "noop_already_exists");
    assert.equal(
      decideSubmitExistingVideo("completed", { status: "failed" }).action,
      "noop_already_exists"
    );
    const failedNoJob = decideSubmitExistingVideo("failed", null);
    assert.deepEqual(failedNoJob, { action: "create_job", resetVideoToPending: true });
    assert.equal(
      decideSubmitExistingVideo("failed", { status: "failed" }).action,
      "reset_failed_job"
    );
    assert.equal(
      decideSubmitExistingVideo("analyzing", { status: "processing" }).action,
      "noop_already_exists"
    );
    assert.equal(decideChannelJobClaim("queued").allowed, true);
    assert.equal(decideChannelJobClaim("processing").allowed, false);
  });

  it("routes legacy updateStatus decisions through lookupJobTransition", () => {
    // Disallowed transitions are rejected
    assert.equal(decideLegacyStatusUpdate("completed", "queued").allowed, false);
    assert.equal(decideLegacyStatusUpdate("completed", "failed").allowed, false);
    assert.equal(decideLegacyStatusUpdate("completed", undefined, "running_critic").allowed, false);
    assert.equal(decideLegacyStatusUpdate("queued", undefined, "running_critic").allowed, false);
    assert.equal(decideLegacyStatusUpdate("failed", undefined, "running_critic").allowed, false);
    assert.equal(decideLegacyStatusUpdate("queued", "completed").allowed, false);
    assert.equal(decideLegacyStatusUpdate("queued", "failed").allowed, false);
    assert.equal(decideLegacyStatusUpdate("failed", "completed").allowed, false);
    assert.equal(decideLegacyStatusUpdate("failed", "processing").allowed, false);

    // Step advancement on processing is allowed via advance_step rule
    const stepAdvance = decideLegacyStatusUpdate("processing", undefined, "fetching_transcript");
    assert.equal(stepAdvance.allowed, true);
    if (stepAdvance.allowed) {
      assert.equal(stepAdvance.nextVideoStatus, "fetching_transcript");
      assert.equal(stepAdvance.statusChanged, false);
    }

    // Allowed transitions carry Lean-verified flags
    const claim = decideLegacyStatusUpdate("queued", "processing");
    assert.equal(claim.allowed, true);
    if (claim.allowed) {
      assert.equal(claim.bumpRunGeneration, true);
      assert.equal(claim.nextVideoStatus, "analyzing");
    }

    const requeue = decideLegacyStatusUpdate("processing", "queued");
    assert.equal(requeue.allowed, true);
    if (requeue.allowed) {
      assert.equal(requeue.clearStartedAt, true);
      assert.equal(requeue.nextVideoStatus, "pending");
    }

    const resubmit = decideLegacyStatusUpdate("failed", "queued");
    assert.equal(resubmit.allowed, true);
    if (resubmit.allowed) {
      assert.equal(resubmit.clearStartedAt, true);
      assert.equal(resubmit.nextVideoStatus, "pending");
    }
  });

  it("extracts YouTube IDs strictly (11 chars) and rejects invalid IDs / path segments", () => {
    assert.equal(extractYouTubeId("  https://youtube.com/shorts/dQw4w9WgXcQ?feature=share "), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://www.youtube.com/live/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?list=PL123&v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("   "), null);

    // Regression: malformed IDs, short/long segments, and path traversal must return null
    assert.equal(extractYouTubeId("https://youtu.be/short"), null);
    assert.equal(extractYouTubeId("https://youtu.be/tooLongVideoId12345"), null);
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQextra"), null);
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=abc/../../evil"), null);
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=bad!@#$%^&*"), null);
    assert.equal(extractYouTubeId("https://youtu.be/channel/UC1234567890"), null);

    assert.equal(constantTimeEqual("Bearer secret123", "Bearer secret123"), true);
    assert.equal(constantTimeEqual("Bearer secret123", "Bearer secret124"), false);
    assert.equal(constantTimeEqual("short", "longer-secret"), false);
  });

  it("sanitizes untrusted webhook nuggets and extractor output safely (including [null] elements)", () => {
    const nuggets = sanitizeWebhookNuggets([
      null,
      undefined,
      42,
      "not-an-object",
      ["nested"],
      { insight: "A", quote: "Q", timestamp: null, confidence: 5.0 },
      { timestamp: "  ", confidence: Number.NaN },
    ]);
    assert.equal(nuggets.length, 2);
    assert.equal(nuggets[0].timestamp, undefined);
    assert.equal(nuggets[0].confidence, 1);
    assert.equal(nuggets[1].conditions_when_true, "Context not specified");
    assert.equal(nuggets[1].confidence, 0.5);

    const ext = sanitizeWebhookExtractorOutput({
      tools_mentioned: [
        null,
        "bad",
        [],
        { tool: "Notion", alternatives: ["Obsidian", 123 as unknown as string] },
      ],
      key_principles: [null, 99, { principle: "Test" }],
    });
    assert.equal(ext?.tools.length, 1);
    assert.deepEqual(ext?.tools[0].alternatives, ["Obsidian"]);
    assert.equal(ext?.tools[0].pricing, "Unknown");
    assert.equal(ext?.principles.length, 1);
    assert.equal(ext?.principles[0].principle, "Test");
    assert.equal(sanitizeWebhookExtractorOutput(null), undefined);
    assert.equal(sanitizeWebhookExtractorOutput([null]), undefined);
  });
});

describe("Domain: Scoring, Verdict Matrix, Channel Aggregation & JSON Helpers", () => {
  it("clamps arbitrary numbers, NaN, and infinities into [0, 100] and [0, 1]", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined, null]) {
      assert.equal(clampScore(bad), 0);
      assert.equal(clampUnitInterval(bad, 0.42), 0.42);
    }
    assert.equal(clampScore(-99), 0);
    assert.equal(clampScore(142.8), 100);
    assert.equal(clampScore(69.6), 70);
    assert.equal(clampUnitInterval(-0.2), 0);
    assert.equal(clampUnitInterval(1.7), 1);
  });

  it("satisfies monotonicity across all 101 integer scores (0..100)", () => {
    const bandOrder = { low: 0, medium: 1, high: 2 };
    const tierOrder = {
      genuinely_educational: 0,
      mostly_legitimate: 1,
      moderately_promotional: 2,
      marketing_heavy: 3,
      heavy_grift: 4,
      pure_grift: 5,
    };
    const trustOrder = { low: 0, medium: 1, high: 2 };

    for (let s = 0; s < 100; s++) {
      assert.ok(bandOrder[classifyScoreBand(s)] <= bandOrder[classifyScoreBand(s + 1)]);
      assert.ok(tierOrder[classifyDeceptionTier(s)] <= tierOrder[classifyDeceptionTier(s + 1)]);
      assert.ok(trustOrder[classifyTrustRating(s)] >= trustOrder[classifyTrustRating(s + 1)]);
    }

    assert.equal(formatTrustRatingLabel(classifyTrustRating(30)), "High");
    assert.equal(formatTrustRatingLabel(classifyTrustRating(31)), "Medium");
    assert.equal(formatTrustRatingLabel(classifyTrustRating(61)), "Low");
  });

  it("covers all 9 distinct verdicts in CONTENT_VERDICT_MATRIX", () => {
    assert.equal(CONTENT_VERDICT_MATRIX.length, 9);
    const seen = new Set<string>();
    for (const d of SCORE_BANDS) {
      for (const s of SCORE_BANDS) {
        seen.add(lookupContentVerdict(d, s));
      }
    }
    assert.equal(seen.size, 9);
    assert.equal(classifyContentVerdict(10, 90), "gem");
    assert.equal(classifyContentVerdict(95, 10), "pure_grift");
    assert.equal(classifyContentVerdict(80, 80), "manipulative_nuggets");
  });

  it("computes channel metrics, trends, repeated phrases, and nugget categories deterministically", () => {
    assert.equal(computeSubstanceTrend([80, 80, 80]), undefined);
    assert.equal(computeSubstanceTrend([90, 85, 80, 50, 55, 60]), "improving");
    assert.equal(computeSubstanceTrend([30, 35, 40, 80, 85, 90]), "declining");
    assert.equal(computeSubstanceTrend([60, 62, 58, 59, 61, 60]), "stable");

    // Deterministic tie-breaking: equal count sorts alphabetically
    const phrases = extractTopRepeatedPhrases([
      "alpha beta gamma",
      "gamma beta alpha",
    ]);
    assert.equal(phrases, "alpha (2), beta (2), gamma (2)");

    const metrics = computeChannelMetrics({
      analysesMostRecentFirst: [
        { deceptionScore: 20, substanceScore: 90 },
        { deceptionScore: 40, substanceScore: 80 },
      ],
      nuggetInsights: ["cold email script", "cold email outreach"],
    });
    assert.equal(metrics?.avgDeceptionScore, 30);
    assert.equal(metrics?.avgSubstanceScore, 85);
    assert.equal(metrics?.totalVideosAnalyzed, 2);
    assert.equal(metrics?.topRepeatedPhrases, "cold (2), email (2)");
    assert.equal(computeChannelMetrics({ analysesMostRecentFirst: [], nuggetInsights: [] }), null);

    assert.equal(categorizeNugget("Use this email template"), "template");
    assert.equal(categorizeNugget("Pre-launch checklist"), "checklist");
    assert.equal(categorizeNugget("Avoid this common mistake"), "warning");
    assert.equal(categorizeNugget("Apply the mental model"), "framework");
    assert.equal(categorizeNugget("First principle of marketing"), "principle");
    assert.equal(categorizeNugget("Install Notion app"), "tool");
    assert.equal(categorizeNugget("Cold outreach tactic"), "tactic");
    assert.equal(categorizeNugget("General observation"), "other");
  });

  it("safely parses valid, invalid, and wrong-shape JSON strings", () => {
    assert.deepEqual(parseJsonArray("[1,2]"), [1, 2]);
    assert.deepEqual(parseJsonArray('{"not":"array"}'), []);
    assert.deepEqual(parseJsonArray("broken"), []);
    assert.deepEqual(parseJsonObject('{"a":1}', { a: 0 }), { a: 1 });
    assert.deepEqual(parseJsonObject("[1,2]", { a: 0 }), { a: 0 });
    assert.equal(safeJsonParse("null", "fallback"), "fallback");
  });
});
