import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  INITIAL_VIDEO_SUBMIT_STATE,
  videoSubmitReducer,
  isVideoSubmitBusy,
  createInitialSearchState,
  searchReducer,
  deriveAnalysisProgress,
  deriveVideoPageView,
  deriveChannelPageView,
  INITIAL_CHANNEL_BULK_STATE,
  channelBulkReducer,
  isChannelJobActive,
  INITIAL_SHARE_STATE,
  shareReducer,
  normalizeClientError,
  isAbortError,
  type SearchState,
} from "../lib/ui-state";

/**
 * Deterministic PRNG (Mulberry32) so property & chaos tests are 100% reproducible.
 */
function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

describe("UI State Machines: Error Normalization & No-User-Stuck Views", () => {
  it("normalizes AbortError, HTML 5xx proxy pages, and malformed error values safely", () => {
    const abortErr = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    assert.equal(isAbortError(abortErr), true);
    assert.equal(normalizeClientError(abortErr, "fallback"), "Request cancelled.");

    const html502 = new Error("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>");
    const msg = normalizeClientError(html502, "fallback");
    assert.ok(!msg.includes("<html") && !msg.includes("<!DOCTYPE"));

    assert.equal(normalizeClientError({}, "fallback"), "fallback");
    assert.equal(normalizeClientError("[object Object]", "fallback"), "fallback");
    assert.equal(normalizeClientError(null, "fallback"), "fallback");
  });

  it("distinguishes loading (undefined) vs not_found (null) on Video & Channel pages (B-09 fix)", () => {
    // Video page never gets stuck on infinite skeleton for missing videoId
    assert.equal(deriveVideoPageView(undefined, undefined, undefined).kind, "loading");
    assert.equal(deriveVideoPageView(null, undefined, undefined).kind, "not_found");

    // Completed video with loading analysis does not flash "No analysis available yet"
    const completedVideo = { status: "completed" as const };
    assert.equal(deriveVideoPageView(completedVideo, undefined, null).kind, "loading_analysis");
    assert.equal(deriveVideoPageView(completedVideo, null, null).kind, "missing_analysis");
    assert.equal(deriveVideoPageView(completedVideo, { id: "a1" }, null).kind, "ready");

    // Desynced job failure surfaces failed state with Retry option instead of spinning forever
    const failedJobView = deriveVideoPageView(
      { status: "analyzing" as const },
      null,
      { status: "failed" as const, lastError: "Worker timeout" }
    );
    assert.equal(failedJobView.kind, "failed");
    if (failedJobView.kind === "failed") {
      assert.equal(failedJobView.errorMessage, "Worker timeout");
    }

    // Analysis progress computes exact step percentages
    const progress = deriveAnalysisProgress(
      { status: "analyzing" },
      { currentStep: "running_extractor" }
    );
    assert.equal(progress.progressPercent, 60);
    assert.equal(progress.steps[0].state, "complete");
    assert.equal(progress.steps[2].state, "current");
    assert.equal(progress.steps[4].state, "pending");

    // Channel page distinguishes loading vs not_found vs ready
    assert.equal(deriveChannelPageView(undefined).kind, "loading");
    assert.equal(deriveChannelPageView(null).kind, "not_found");
    const readyCh = deriveChannelPageView({ avgDeceptionScore: 22 });
    assert.equal(readyCh.kind, "ready");
    if (readyCh.kind === "ready") {
      assert.equal(readyCh.trustRating, "high");
    }
    assert.equal(isChannelJobActive({ status: "fetching_videos" }), true);
    assert.equal(isChannelJobActive({ status: "completed" }), false);
  });

  it("prevents double-submit and drops stale responses in videoSubmitReducer", () => {
    let state = INITIAL_VIDEO_SUBMIT_STATE;
    state = videoSubmitReducer(state, { type: "EDIT_URL", url: "bad-url" });
    state = videoSubmitReducer(state, { type: "SUBMIT_BEGIN" });
    assert.equal(state.status, "validation_error");

    // Editing clears validation error
    state = videoSubmitReducer(state, { type: "EDIT_URL", url: "dQw4w9WgXcQ" });
    assert.equal(state.status, "idle");

    state = videoSubmitReducer(state, { type: "SUBMIT_BEGIN" });
    assert.equal(state.status, "submitting");
    assert.equal(isVideoSubmitBusy(state), true);
    const gen1 = state.requestGen;

    // Duplicate submit while busy is ignored (no requestGen bump)
    const dup = videoSubmitReducer(state, { type: "SUBMIT_BEGIN" });
    assert.equal(dup.requestGen, gen1);

    // Stale error from wrong gen is ignored
    const staleErr = videoSubmitReducer(state, {
      type: "SUBMIT_FAILED",
      requestGen: gen1 - 1,
      error: "stale",
    });
    assert.equal(staleErr.status, "submitting");

    // Matching success moves to redirecting
    const ok = videoSubmitReducer(state, {
      type: "SUBMIT_SUCCEEDED",
      requestGen: gen1,
      videoId: "vid_123",
    });
    assert.equal(ok.status, "redirecting");
  });

  it("keeps shareReducer timer resets isolated by monotonic requestGen", () => {
    let s = INITIAL_SHARE_STATE;
    s = shareReducer(s, { type: "COPIED" }); // gen 1
    s = shareReducer(s, { type: "COPIED" }); // gen 2
    // Timer for gen 1 fires late -> must NOT clear gen 2's copied state
    s = shareReducer(s, { type: "RESET", requestGen: 1 });
    assert.equal(s.status, "copied");
    // Timer for gen 2 fires -> resets cleanly to idle
    s = shareReducer(s, { type: "RESET", requestGen: 2 });
    assert.equal(s.status, "idle");
  });
});

describe("Chaos & Property Simulation: Out-of-Order, Abort, 5xx, HTML & Malformed Payloads", () => {
  it("searchReducer maintains executedQuery consistency across 500 randomized chaos events", () => {
    const rng = createRng(20261128);
    const queries = ["productivity", "marketing", "youtube growth", "cold email", "copywriting"];

    interface MockResult {
      readonly queryTag: string;
      readonly id: string;
    }

    interface PendingFlight {
      readonly gen: number;
      readonly query: string;
      readonly outcome: "success" | "empty" | "html502" | "abort" | "malformed";
    }

    let state: SearchState<MockResult> = createInitialSearchState<MockResult>();
    const inFlight: PendingFlight[] = [];
    let resolvedApplied = 0;
    let staleDropped = 0;

    for (let step = 0; step < 600; step++) {
      const roll = rng();

      if (roll < 0.26) {
        // User types a new draft query (even while searching or viewing results)
        const q = queries[Math.floor(rng() * queries.length)];
        state = searchReducer(state, { type: "SET_DRAFT", draftQuery: q });
      } else if (roll < 0.54) {
        // User submits search
        const prevGen = state.requestGen;
        state = searchReducer(state, { type: "START_SEARCH" });
        if (state.requestGen > prevGen && state.status === "searching") {
          const outcomeRoll = rng();
          const outcome: PendingFlight["outcome"] =
            outcomeRoll < 0.45
              ? "success"
              : outcomeRoll < 0.65
                ? "empty"
                : outcomeRoll < 0.8
                  ? "html502"
                  : outcomeRoll < 0.9
                    ? "abort"
                    : "malformed";
          inFlight.push({
            gen: state.requestGen,
            query: state.executedQuery,
            outcome,
          });
        }
      } else if (roll < 0.95 && inFlight.length > 0) {
        // Deliver a RANDOM in-flight response (simulating out-of-order network latency!)
        const idx = Math.floor(rng() * inFlight.length);
        const [flight] = inFlight.splice(idx, 1);
        const wasCurrent = state.status === "searching" && flight.gen === state.requestGen;

        if (flight.outcome === "success") {
          state = searchReducer(state, {
            type: "SEARCH_RESOLVED",
            requestGen: flight.gen,
            results: [{ queryTag: flight.query, id: `n_${flight.gen}` }],
          });
        } else if (flight.outcome === "empty") {
          state = searchReducer(state, {
            type: "SEARCH_RESOLVED",
            requestGen: flight.gen,
            results: [],
          });
        } else if (flight.outcome === "malformed") {
          state = searchReducer(state, {
            type: "SEARCH_RESOLVED",
            requestGen: flight.gen,
            results: null as unknown as MockResult[],
          });
        } else if (flight.outcome === "abort") {
          state = searchReducer(state, {
            type: "SEARCH_ABORTED",
            requestGen: flight.gen,
          });
        } else {
          state = searchReducer(state, {
            type: "SEARCH_FAILED",
            requestGen: flight.gen,
            error: normalizeClientError(
              new Error("<!DOCTYPE html><html>502 Bad Gateway</html>"),
              "Search failed"
            ),
          });
        }

        if (wasCurrent) resolvedApplied++;
        else staleDropped++;
      } else {
        // User clicks Clear
        state = searchReducer(state, { type: "CLEAR" });
      }

      // INVARIANT 1: Results ALWAYS match executedQuery (never stale out-of-order data)
      if (state.status === "success") {
        assert.ok(state.results.length > 0);
        for (const item of state.results) {
          assert.equal(item.queryTag, state.executedQuery);
        }
      }

      // INVARIANT 2: Error message NEVER leaks raw HTML
      if (state.status === "error") {
        assert.ok(!state.error.includes("<!DOCTYPE"));
        assert.ok(!state.error.includes("<html"));
      }

      // INVARIANT 3: User can ALWAYS recover to idle via CLEAR (never stuck!)
      const recovered = searchReducer(state, { type: "CLEAR" });
      assert.equal(recovered.status, "idle");
    }

    assert.ok(resolvedApplied > 20, "Chaos simulation should exercise current deliveries");
    assert.ok(staleDropped > 5, "Chaos simulation should exercise out-of-order stale drops");
  });

  it("channelBulkReducer never gets stuck across 200 randomized submit/fail/stale sequences", () => {
    const rng = createRng(991177);
    let state = INITIAL_CHANNEL_BULK_STATE;
    const pendingGens: number[] = [];

    for (let i = 0; i < 200; i++) {
      const r = rng();
      if (r < 0.35) {
        const before = state.requestGen;
        state = channelBulkReducer(state, { type: "SUBMIT_START" });
        if (state.requestGen > before) {
          pendingGens.push(state.requestGen);
        }
      } else if (r < 0.8 && pendingGens.length > 0) {
        const idx = Math.floor(rng() * pendingGens.length);
        const [gen] = pendingGens.splice(idx, 1);
        if (rng() < 0.5) {
          state = channelBulkReducer(state, { type: "SUBMIT_SUCCEEDED", requestGen: gen });
        } else {
          state = channelBulkReducer(state, {
            type: "SUBMIT_FAILED",
            requestGen: gen,
            error: normalizeClientError(new Error("Channel already has an active job"), "Failed"),
          });
        }
      } else {
        state = channelBulkReducer(state, { type: "CLEAR_ERROR" });
      }

      assert.ok(["idle", "submitting", "error"].includes(state.status));
    }

    // Drain any remaining in-flight generation -> returns cleanly to idle or error, then CLEAR_ERROR -> idle
    for (const gen of pendingGens) {
      state = channelBulkReducer(state, { type: "SUBMIT_FAILED", requestGen: gen, error: "timeout" });
    }
    state = channelBulkReducer(state, { type: "CLEAR_ERROR" });
    assert.equal(state.status, "idle");
  });
});
