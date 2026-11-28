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

  it("deduplicates concurrent video jobs in InFlightJobRegistry with generation-aware release", () => {
    const reg = new InFlightJobRegistry();
    assert.equal(reg.tryAcquire("vid1", 1), true);
    assert.equal(reg.tryAcquire("vid1", 2), false);
    assert.equal(reg.size, 1);

    // Mismatched generation cannot release active lock
    assert.equal(reg.release("vid1", 99), false);
    assert.equal(reg.isActive("vid1"), true);

    assert.equal(reg.release("vid1", 1), true);
    assert.equal(reg.size, 0);
    assert.equal(reg.tryAcquire("vid1", 2), true);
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
