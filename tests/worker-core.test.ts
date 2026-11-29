import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  extractJson,
  findBalancedJsonObject,
  coerceCriticOutput,
  coerceVerifierOutput,
  normalizeVerificationStatus,
  parseMarkdownVerifier,
  resolveFinalScores,
  InFlightJobRegistry,
  runWithTimeout,
  parsePositiveTimeoutMs,
  classifyWebhookHttpStatus,
  computeRetryBackoffMs,
  deliverWebhookWithRetry,
  type CriticOutput,
} from "../analysis-worker/src/core";
import {
  createCriticCaptureSession,
  createExtractorCaptureSession,
  createVerifierCaptureSession,
} from "../analysis-worker/src/analysis-tools";

describe("Worker Core: JSON Extraction & Coercion Bug Fixes", () => {
  it("extracts JSON containing braces and escaped quotes inside strings (B-04 fix)", () => {
    const rawText = `Sure, here is the output:
    {
      "overall_take": "Says {make $10k} with \\"zero effort\\" }}}} totally bogus.",
      "deception_score": 88,
      "substance_score": 12
    }
    Thanks!`;

    const extracted = findBalancedJsonObject(rawText);
    assert.ok(extracted);
    const parsed = extractJson<{ overall_take: string; deception_score: number }>(rawText, "Critic");
    assert.equal(parsed.deception_score, 88);
    assert.match(parsed.overall_take, /\{make \$10k\}/);
  });

  it("handles leading non-JSON brace before actual JSON object and fenced markdown", () => {
    const text = `Note {see transcript} -> {"deception_score": 42, "substance_score": 77}`;
    const parsed = extractJson<{ deception_score: number; substance_score: number }>(text, "Critic");
    assert.equal(parsed.deception_score, 42);
    assert.equal(parsed.substance_score, 77);

    const fenced = "```json\n{\"verification_status\": \"passed_with_corrections\"}\n```";
    const parsedFenced = extractJson<{ verification_status: string }>(fenced, "Verifier");
    assert.equal(parsedFenced.verification_status, "passed_with_corrections");
  });

  it("rejects fenced non-object JSON (null/array/primitive) and falls back to valid object", () => {
    const fencedNullThenObj =
      '```json\nnull\n```\nActual output:\n{"deception_score": 31, "substance_score": 82}';
    const res1 = extractJson<{ deception_score: number; substance_score: number }>(
      fencedNullThenObj,
      "Critic"
    );
    assert.equal(res1.deception_score, 31);
    assert.equal(res1.substance_score, 82);

    const fencedArrayThenObj =
      '```json\n[1, 2, 3]\n```\n```json\n{"verification_status": "passed"}\n```';
    const res2 = extractJson<{ verification_status: string }>(fencedArrayThenObj, "Verifier");
    assert.equal(res2.verification_status, "passed");

    assert.throws(() => extractJson("```json\nnull\n```", "Critic"), /did not produce valid JSON/);
    assert.throws(() => extractJson("```json\n[1,2]\n```", "Critic"), /did not produce valid JSON/);
    assert.throws(() => extractJson("```json\n42\n```", "Critic"), /did not produce valid JSON/);
  });

  it("handles [null] and non-object elements safely inside coerceCriticOutput & coerceVerifierOutput", () => {
    const critic = coerceCriticOutput({
      overall_take: "Mixed",
      deception_score: 50,
      valid_nuggets: [null, 123, ["arr"], { insight: "Real insight", quote: "Q", confidence: 0.9 }],
      misleading_points: [null, "bad", { claim: "Fake", quote: "Q", why_misleading: "W", severity: "major" }],
      hard_parts_skipped: [null, undefined, "Consistency"],
      marketing_tactics_used: [null, { tactic: "FOMO", example: "Act now", effectiveness: "high" }],
    });
    assert.equal(critic.valid_nuggets.length, 1);
    assert.equal(critic.valid_nuggets[0].insight, "Real insight");
    assert.equal(critic.misleading_points.length, 1);
    assert.equal(critic.misleading_points[0].claim, "Fake");
    assert.deepEqual(critic.hard_parts_skipped, ["Consistency"]);
    assert.equal(critic.marketing_tactics_used.length, 1);

    const verifier = coerceVerifierOutput(
      {
        verification_status: "passed_with_corrections",
        critic_corrections: [null, { original_claim: "A", issue: "B", correction: "C", severity: "minor" }],
        extractor_corrections: [null, 42],
        missed_context: [null],
        factual_errors: [null],
      },
      critic
    );
    assert.equal(verifier.critic_corrections.length, 1);
    assert.equal(verifier.extractor_corrections.length, 0);
    assert.equal(verifier.missed_context.length, 0);
    assert.equal(verifier.factual_errors.length, 0);
  });

  it("correctly classifies passed_with_corrections instead of shadowing with passed (B-03 fix)", () => {
    assert.equal(normalizeVerificationStatus("passed_with_corrections"), "passed_with_corrections");
    assert.equal(normalizeVerificationStatus("PASSED_WITH_CORRECTIONS"), "passed_with_corrections");
    assert.equal(normalizeVerificationStatus("passed with minor corrections"), "passed_with_corrections");
    assert.equal(normalizeVerificationStatus("needs_review"), "needs_review");
    assert.equal(normalizeVerificationStatus("passed"), "passed");
    assert.equal(normalizeVerificationStatus("unexpected_value"), "needs_review");

    const baseCritic = coerceCriticOutput({
      overall_take: "Harsh verdict",
      deception_score: 85,
      substance_score: 20,
    });
    const coerced = coerceVerifierOutput(
      {
        verification_status: "passed_with_corrections",
        score_adjustments: {
          original_deception_score: 85,
          adjusted_deception_score: 120, // out of range -> must clamp to 100
          adjustment_reason: "Adjusted",
          original_substance_score: 20,
          adjusted_substance_score: -5, // out of range -> must clamp to 0
        },
        fair_take: "Balanced",
        confidence: 1.5,
      },
      baseCritic
    );
    assert.equal(coerced.verification_status, "passed_with_corrections");
    assert.equal(coerced.score_adjustments.adjusted_deception_score, 100);
    assert.equal(coerced.score_adjustments.adjusted_substance_score, 0);
    assert.equal(coerced.confidence, 1);
  });

  it("clamps critic scores and preserves novelty_score & rigor_score (B-05 fix)", () => {
    const critic = coerceCriticOutput({
      overall_take: "Solid breakdown",
      deception_score: -10,
      substance_score: 105.4,
      novelty_score: 77,
      rigor_score: 84,
      marketing_to_instruction_ratio: 2.5,
      misleading_points: [{ claim: "X", quote: "Y", why_misleading: "Z", severity: "BOGUS" }],
    });

    assert.equal(critic.deception_score, 0);
    assert.equal(critic.substance_score, 100);
    assert.equal(critic.novelty_score, 77);
    assert.equal(critic.rigor_score, 84);
    assert.equal(critic.marketing_to_instruction_ratio, 1);
    assert.equal(critic.misleading_points[0].severity, "minor");

    const finalScores = resolveFinalScores(critic, null);
    assert.equal(finalScores.finalNoveltyScore, 77);
    assert.equal(finalScores.finalRigorScore, 84);

    const mdVerifier = parseMarkdownVerifier(
      "## Summary\n**Fair summary here**\n- **Deception score should be 15**\n- **Substance score should be 92**",
      critic
    );
    assert.equal(mdVerifier?.verification_status, "passed_with_corrections");
    assert.equal(mdVerifier?.score_adjustments.adjusted_deception_score, 15);
    assert.equal(mdVerifier?.score_adjustments.adjusted_substance_score, 92);
  });
});

describe("Worker Concurrency: Isolated Per-Invocation Capture Sessions (B-01 fix)", () => {
  it("isolates 25 interleaved concurrent capture sessions with zero cross-video leakage", async () => {
    const sessions = Array.from({ length: 25 }, (_, i) => ({
      videoId: `video_${i}`,
      critic: createCriticCaptureSession(),
      extractor: createExtractorCaptureSession(),
      verifier: createVerifierCaptureSession(),
      expectedDeception: i * 4,
    }));

    // Interleave submissions asynchronously in scrambled order
    await Promise.all(
      sessions.map(async (s, i) => {
        await Promise.resolve();
        const criticPayload: CriticOutput = {
          overall_take: `Take for ${s.videoId}`,
          misleading_points: [],
          valid_nuggets: [],
          hard_parts_skipped: [],
          marketing_tactics_used: [],
          deception_score: s.expectedDeception,
          substance_score: 100 - s.expectedDeception,
          marketing_to_instruction_ratio: 0.2,
          one_line_roast: `Roast ${i}`,
        };
        s.critic.submitDirect(criticPayload);
        s.verifier.submitDirect({
          verification_status: "passed",
          critic_corrections: [],
          extractor_corrections: [],
          missed_context: [],
          factual_errors: [],
          score_adjustments: {
            original_deception_score: s.expectedDeception,
            adjusted_deception_score: s.expectedDeception,
            adjustment_reason: "OK",
            original_substance_score: 100 - s.expectedDeception,
            adjusted_substance_score: 100 - s.expectedDeception,
          },
          fair_take: `Fair ${s.videoId}`,
          confidence: 0.9,
          needs_human_review: false,
        });
      })
    );

    for (const s of sessions) {
      assert.equal(s.critic.getCaptured()?.deception_score, s.expectedDeception);
      assert.equal(s.critic.getCaptured()?.overall_take, `Take for ${s.videoId}`);
      assert.equal(s.verifier.getCaptured()?.fair_take, `Fair ${s.videoId}`);
      assert.equal(s.extractor.getCaptured(), null);
    }
  });

  it("distinguishes same-gen duplicates, different-gen 409 conflicts, TTL superseding & lease release", () => {
    const reg = new InFlightJobRegistry({ ttlMs: 10_000 });

    // Initial acquisition for gen 1 at t=1000
    const acq1 = reg.acquire("vid1", 1, 1000);
    assert.equal(acq1.outcome, "acquired");
    if (acq1.outcome !== "acquired") throw new Error("Expected acquired");
    assert.equal(acq1.supersededPrevious, false);

    // Same-generation duplicate within TTL -> idempotent duplicate_same_generation (200)
    const dup1 = reg.acquire("vid1", 1, 2000);
    assert.equal(dup1.outcome, "duplicate_same_generation");

    // Newer generation while gen 1 is still fresh -> conflict_different_generation (409, NOT 200!)
    const conflict2 = reg.acquire("vid1", 2, 5000);
    assert.equal(conflict2.outcome, "conflict_different_generation");
    assert.equal(reg.size, 1);

    // Mismatched generation or undefined cannot release gen 1's active lock
    assert.equal(reg.release("vid1", 99), false);
    assert.equal(reg.release("vid1", undefined), false);
    assert.equal(reg.isActive("vid1"), true);

    // Once gen 1 exceeds TTL (t=11000 >= 1000+10000), gen 2 supersedes/evicts it
    const acq2 = reg.acquire("vid1", 2, 11_000);
    assert.equal(acq2.outcome, "acquired");
    if (acq2.outcome !== "acquired") throw new Error("Expected superseded acquisition");
    assert.equal(acq2.supersededPrevious, true);
    assert.equal(reg.get("vid1")?.runGeneration, 2);

    // Superseded gen 1's late finally-block release MUST NOT evict gen 2
    assert.equal(reg.release("vid1", 1, acq1.leaseId), false);
    assert.equal(reg.isActive("vid1"), true);

    // Gen 2 releases cleanly with matching gen & leaseId
    assert.equal(reg.release("vid1", 2, acq2.leaseId), true);
    assert.equal(reg.size, 0);

    // Legacy undefined-gen lease isolation across TTL superseding
    const sync1 = reg.acquire("vid2", undefined, 1000);
    assert.equal(sync1.outcome, "acquired");
    if (sync1.outcome !== "acquired") throw new Error("Expected acquired");
    const sync2 = reg.acquire("vid2", undefined, 12_000);
    assert.equal(sync2.outcome, "acquired");
    if (sync2.outcome !== "acquired") throw new Error("Expected acquired");
    assert.equal(reg.release("vid2", undefined, sync1.leaseId), false);
    assert.equal(reg.release("vid2", undefined, sync2.leaseId), true);
  });

  it("bounds hung pipeline executions with runWithTimeout and aborts controller", async () => {
    assert.equal(parsePositiveTimeoutMs("5000", 1000), 5000);
    assert.equal(parsePositiveTimeoutMs("-5", 1000), 1000);
    assert.equal(parsePositiveTimeoutMs("abc", 1000), 1000);

    const fast = await runWithTimeout(async () => "ok", 500, "FastOp");
    assert.equal(fast, "ok");

    let aborted = false;
    await assert.rejects(
      () =>
        runWithTimeout(
          (controller) =>
            new Promise<string>((_resolve) => {
              controller.signal.addEventListener("abort", () => {
                aborted = true;
              });
            }),
          20,
          "HungPipeline"
        ),
      /HungPipeline timed out after 20ms/
    );
    assert.equal(aborted, true);
  });
});

describe("Worker Resilience: Webhook Retry & Chaos Recovery", () => {
  it("classifies HTTP statuses and computes bounded exponential backoff", () => {
    assert.equal(classifyWebhookHttpStatus(200), "delivered");
    assert.equal(classifyWebhookHttpStatus(408), "retryable");
    assert.equal(classifyWebhookHttpStatus(429), "retryable");
    assert.equal(classifyWebhookHttpStatus(503), "retryable");
    assert.equal(classifyWebhookHttpStatus(400), "permanent_failure");
    assert.equal(classifyWebhookHttpStatus(401), "permanent_failure");

    assert.equal(computeRetryBackoffMs(0, 100, 1000), 100);
    assert.equal(computeRetryBackoffMs(1, 100, 1000), 200);
    assert.equal(computeRetryBackoffMs(10, 100, 1000), 1000);
  });

  it("retries transient 503 and network errors then succeeds (zero sleep)", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const fakeFetch: typeof fetch = async () => {
      calls++;
      if (calls === 1) {
        return new Response("<!DOCTYPE html><h1>503 Service Unavailable</h1>", { status: 503 });
      }
      if (calls === 2) {
        throw new Error("ECONNRESET");
      }
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    };

    const res = await deliverWebhookWithRetry(
      "https://example.convex.site/webhook/analysis-complete",
      { videoId: "v1", success: true, runGeneration: 3 },
      {
        webhookSecret: "test-secret",
        maxAttempts: 4,
        fetchImpl: fakeFetch,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
      }
    );

    assert.equal(res.delivered, true);
    assert.equal(res.attempts, 3);
    assert.equal(res.status, 200);
    assert.deepEqual(sleeps, [500, 1000]);
  });

  it("stops immediately on permanent 401 auth failure without wasting retries", async () => {
    let calls = 0;
    const res = await deliverWebhookWithRetry(
      "https://example.convex.site/webhook/analysis-complete",
      { videoId: "v1", success: true },
      {
        maxAttempts: 3,
        fetchImpl: async () => {
          calls++;
          return new Response("Unauthorized", { status: 401 });
        },
        sleepImpl: async () => {
          assert.fail("Should not sleep on permanent 4xx failure");
        },
      }
    );

    assert.equal(res.delivered, false);
    assert.equal(res.attempts, 1);
    assert.equal(calls, 1);
  });
});
