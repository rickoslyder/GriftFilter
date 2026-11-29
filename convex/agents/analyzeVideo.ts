"use node";
// Main analysis orchestration - calls external worker service
// Uses async webhook pattern with runGeneration fencing to prevent stale callbacks.

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { MIN_TRANSCRIPT_LENGTH } from "../domain/constants";

const WORKER_URL = process.env.ANALYSIS_WORKER_URL || "https://griftfilter-worker.rbnk.uk";
const CONVEX_SITE_URL = process.env.CONVEX_SITE_URL || "https://agile-bass-829.convex.site";
const WORKER_DISPATCH_TIMEOUT_MS = 30_000;

/**
 * Main analysis action - dispatches transcript to external worker service.
 * When invoked by jobProcessor (runGeneration supplied), jobProcessor owns retry/fail transitions.
 */
export const runAnalysis = internalAction({
  args: {
    videoId: v.id("videos"),
    skipVerifier: v.optional(v.boolean()),
    runGeneration: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ success: boolean; analysisId?: string; error?: string }> => {
    const { videoId, skipVerifier = false, runGeneration } = args;

    try {
      const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (!video) {
        throw new Error("Video not found");
      }

      // Support both inline transcriptText and large transcripts stored in Convex file storage
      let transcript = video.transcriptText;
      if ((!transcript || transcript.trim().length < MIN_TRANSCRIPT_LENGTH) && video.transcriptStorageId) {
        const blob = await ctx.storage.get(video.transcriptStorageId);
        if (blob) {
          transcript = await blob.text();
        }
      }

      if (!transcript || transcript.trim().length < MIN_TRANSCRIPT_LENGTH) {
        throw new Error("No transcript available - run fetchTranscript first");
      }

      await ctx.runMutation(internal.analysisJobs.advanceJobStep, {
        videoId,
        currentStep: "running_critic",
        runGeneration,
      });

      console.log(`[GriftFilter] Calling worker (async) for: ${video.title}`);
      const webhookUrl = `${CONVEX_SITE_URL}/webhook/analysis-complete`;

      const response = await fetch(`${WORKER_URL}/analyze-async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(WORKER_DISPATCH_TIMEOUT_MS),
        body: JSON.stringify({
          videoId,
          title: video.title || "Unknown Title",
          transcript,
          skipVerifier,
          webhookUrl,
          ...(runGeneration !== undefined ? { runGeneration } : {}),
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Worker request failed: ${response.status} - ${errorText}`);
      }

      const result = (await response.json()) as { accepted?: boolean; error?: string };

      if (!result.accepted) {
        throw new Error(result.error || "Worker did not accept the job");
      }

      console.log(`[GriftFilter] Worker accepted job for: ${video.title}`);
      return { success: true };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Unknown error";
      console.error(`[GriftFilter] Failed to submit analysis job:`, errorMessage);

      // When invoked directly without jobProcessor ownership, record failure atomically.
      // When runGeneration is provided, jobProcessor owns retry/requeue/fail via recordDispatchFailure.
      if (runGeneration === undefined) {
        await ctx.runMutation(internal.analysisJobs.failAnalysisRun, {
          videoId,
          errorMessage,
        });
      }

      return {
        success: false,
        error: errorMessage,
      };
    }
  },
});
