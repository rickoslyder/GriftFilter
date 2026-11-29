// Job processor for handling queued analysis jobs
// Triggered via cron or manually; all state mutations go through atomic owners in analysisJobs.ts.

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal, api } from "./_generated/api";

/**
 * Process the next queued job using atomic claim + runGeneration fencing.
 */
export const processNextJob = action({
  args: {},
  handler: async (ctx): Promise<{ processed: boolean; videoId?: string; error?: string }> => {
    // Atomic CAS claim prevents TOCTOU double-dispatch across overlapping crons/triggers
    const claim = await ctx.runMutation(internal.analysisJobs.claimNextQueuedJob, {});
    if (!claim.claimed) {
      return { processed: false };
    }

    const { videoId, runGeneration } = claim;

    try {
      const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (!video) {
        throw new Error("Video not found");
      }

      // Step 1: Fetch transcript if needed
      if (!video.transcriptText && !video.transcriptStorageId) {
        console.log(`[JobProcessor] Fetching transcript for: ${video.ytVideoId}`);
        await ctx.runMutation(internal.analysisJobs.advanceJobStep, {
          videoId,
          currentStep: "fetching_transcript",
          runGeneration,
        });

        const transcriptResult = await ctx.runAction(api.transcripts.fetchTranscript, {
          videoId,
          managedByJob: true,
        });
        if (!transcriptResult.success) {
          throw new Error(transcriptResult.error || "Failed to fetch transcript");
        }
      }

      // Step 2: Dispatch async analysis pipeline to external worker (results arrive via webhook)
      console.log(`[JobProcessor] Running analysis for: ${video.title || video.ytVideoId}`);
      const analysisResult = await ctx.runAction(
        internal.agents.analyzeVideo.runAnalysis,
        {
          videoId,
          skipVerifier: false,
          runGeneration,
        }
      );

      if (!analysisResult.success) {
        throw new Error(analysisResult.error || "Analysis failed");
      }

      console.log(`[JobProcessor] Dispatched analysis for video: ${videoId} (gen=${runGeneration})`);
      return { processed: true, videoId };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
      console.error(`[JobProcessor] Failed to process job:`, errorMessage);

      // Atomic retry/fail decision reads fresh attempts inside the mutation & clears startedAt on requeue
      const failureResult = await ctx.runMutation(
        internal.analysisJobs.recordDispatchFailure,
        {
          videoId,
          errorMessage,
          runGeneration,
          allowRetry: true,
        }
      );

      if (failureResult.action === "requeued") {
        console.log(`[JobProcessor] Requeued job (attempt ${failureResult.attempts})`);
        return {
          processed: false,
          videoId,
          error: `Requeued for retry (attempt ${failureResult.attempts})`,
        };
      }

      return {
        processed: false,
        videoId,
        error: errorMessage,
      };
    }
  },
});

/**
 * Process all queued jobs (batch processing)
 */
export const processAllJobs = action({
  args: {
    maxJobs: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ processed: number; failed: number }> => {
    const maxJobs = args.maxJobs ?? 10;
    let processed = 0;
    let failed = 0;

    for (let i = 0; i < maxJobs; i++) {
      const result = await ctx.runAction(api.jobProcessor.processNextJob, {});

      if (!result.processed && !result.error) {
        break;
      }

      if (result.processed) {
        processed++;
      } else {
        failed++;
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    console.log(`[JobProcessor] Batch complete: ${processed} processed, ${failed} failed`);
    return { processed, failed };
  },
});

/**
 * Recover stuck jobs that have been processing for too long.
 * Each recovery re-verifies stuckness inside resetStuckJob and updates job+video atomically.
 */
export const recoverStuckJobs = action({
  args: {},
  handler: async (ctx): Promise<{ recovered: number; failed: number; checked: number }> => {
    const stuckJobs = await ctx.runQuery(internal.analysisJobs.getStuckJobs, {});

    if (stuckJobs.length === 0) {
      return { recovered: 0, failed: 0, checked: 0 };
    }

    console.log(`[JobProcessor] Found ${stuckJobs.length} stuck job(s) to recover`);

    let recovered = 0;
    let failed = 0;

    for (const job of stuckJobs) {
      const elapsedMinutes = Math.round((Date.now() - (job.startedAt || 0)) / 60000);

      console.log(
        `[JobProcessor] Recovering stuck job for video ${job.videoId} ` +
          `(step: ${job.currentStep}, elapsed: ${elapsedMinutes}min, attempts: ${job.attempts})`
      );

      const result = await ctx.runMutation(internal.analysisJobs.resetStuckJob, {
        jobId: job._id,
        reason: `Job stuck at step "${job.currentStep ?? "unknown"}" for ${elapsedMinutes} minutes`,
      });

      if (result.action === "requeued") {
        recovered++;
        console.log(`[JobProcessor] Requeued job (attempt ${result.attempts})`);
      } else if (result.action === "marked_failed") {
        failed++;
        console.log(`[JobProcessor] Marked job as permanently failed`);
      }
    }

    console.log(`[JobProcessor] Recovery complete: ${recovered} recovered, ${failed} marked failed`);
    return { recovered, failed, checked: stuckJobs.length };
  },
});

/**
 * Trigger analysis for a specific video using atomic claimJobForVideo.
 */
export const triggerAnalysis = action({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (
    ctx,
    args
  ): Promise<{
    processed: boolean;
    videoId?: string;
    error?: string;
    success?: boolean;
    message?: string;
  }> => {
    const claim = await ctx.runMutation(internal.analysisJobs.claimJobForVideo, {
      videoId: args.videoId,
    });

    if (!claim.claimed) {
      if (claim.reason === "video_not_found") {
        throw new Error("Video not found");
      }
      if ("alreadyCompleted" in claim && claim.alreadyCompleted) {
        return { processed: true, success: true, message: "Already analyzed" };
      }
      return { processed: false, message: "Already being analyzed" };
    }

    const { runGeneration } = claim;

    try {
      const video = await ctx.runQuery(internal.videos.getVideoInternal, {
        videoId: args.videoId,
      });
      if (!video) {
        throw new Error("Video not found");
      }

      if (!video.transcriptText && !video.transcriptStorageId) {
        await ctx.runMutation(internal.analysisJobs.advanceJobStep, {
          videoId: args.videoId,
          currentStep: "fetching_transcript",
          runGeneration,
        });

        const transcriptResult = await ctx.runAction(api.transcripts.fetchTranscript, {
          videoId: args.videoId,
          managedByJob: true,
        });
        if (!transcriptResult.success) {
          throw new Error(transcriptResult.error || "Failed to fetch transcript");
        }
      }

      const analysisResult = await ctx.runAction(
        internal.agents.analyzeVideo.runAnalysis,
        {
          videoId: args.videoId,
          skipVerifier: false,
          runGeneration,
        }
      );

      if (!analysisResult.success) {
        throw new Error(analysisResult.error || "Analysis failed");
      }

      return { processed: true, videoId: args.videoId, success: true };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);

      await ctx.runMutation(internal.analysisJobs.recordDispatchFailure, {
        videoId: args.videoId,
        errorMessage,
        runGeneration,
        allowRetry: false,
      });

      return { processed: false, videoId: args.videoId, error: errorMessage };
    }
  },
});
