// Job processor for handling queued analysis jobs
// This can be triggered manually or via a scheduled function

import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal, api } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import type { FunctionReference } from "convex/server";

// Type for the runAnalysis internal action
// This is needed until proper Convex codegen runs
type RunAnalysisRef = FunctionReference<
  "action",
  "internal",
  { videoId: Id<"videos">; skipVerifier?: boolean },
  { success: boolean; analysisId?: string; error?: string }
>;

// Maximum retry attempts before permanent failure
const MAX_RETRY_ATTEMPTS = 3;

/**
 * Process the next queued job
 * Call this manually or set up a cron to poll regularly
 */
export const processNextJob = action({
  args: {},
  handler: async (ctx): Promise<{ processed: boolean; videoId?: string; error?: string }> => {
    // Get next queued job
    const job = await ctx.runQuery(internal.analysisJobs.getNextQueuedJob, {});

    if (!job) {
      return { processed: false };
    }

    const videoId = job.videoId;

    try {
      // Mark job as started
      await ctx.runMutation(internal.analysisJobs.markJobStarted, { jobId: job._id });

      // Get video details
      const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (!video) {
        throw new Error("Video not found");
      }

      // CRITICAL FIX: Sync video status with job status
      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId,
        status: "analyzing",
      });

      // Step 1: Fetch transcript if needed
      if (!video.transcriptText) {
        console.log(`[JobProcessor] Fetching transcript for: ${video.ytVideoId}`);
        await ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId,
          currentStep: "fetching_transcript",
        });

        const transcriptResult = await ctx.runAction(api.transcripts.fetchTranscript, { videoId });
        if (!transcriptResult.success) {
          throw new Error(transcriptResult.error || "Failed to fetch transcript");
        }
      }

      // Step 2: Run the analysis pipeline
      console.log(`[JobProcessor] Running analysis for: ${video.title || video.ytVideoId}`);
      // Cast to proper type until Convex codegen runs
      const runAnalysisRef = internal["agents/analyzeVideo" as keyof typeof internal] as unknown as { runAnalysis: RunAnalysisRef };
      const analysisResult = await ctx.runAction(runAnalysisRef.runAnalysis, {
        videoId,
        skipVerifier: false,
      });

      if (!analysisResult.success) {
        throw new Error(analysisResult.error || "Analysis failed");
      }

      // Step 3: Update channel metrics if channel exists
      const updatedVideo = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (updatedVideo?.channelId) {
        await ctx.runMutation(internal.channels.updateChannelMetrics, {
          channelId: updatedVideo.channelId,
        });
      }

      console.log(`[JobProcessor] Completed analysis for video: ${videoId}`);
      return { processed: true, videoId };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
      console.error(`[JobProcessor] Failed to process job:`, errorMessage);

      // CRITICAL FIX: Retry logic - requeue if under max attempts
      const currentAttempts = job.attempts || 0;

      if (currentAttempts < MAX_RETRY_ATTEMPTS) {
        // Requeue for retry
        console.log(`[JobProcessor] Requeuing job (attempt ${currentAttempts + 1}/${MAX_RETRY_ATTEMPTS})`);
        await ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId,
          status: "queued", // Go back to queue
          lastError: `Attempt ${currentAttempts + 1}: ${errorMessage}`,
        });

        // Keep video in pending state for retry
        await ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId,
          status: "pending",
        });

        return {
          processed: false,
          videoId,
          error: `Requeued for retry (attempt ${currentAttempts + 1})`,
        };
      }

      // Max retries exceeded - mark as permanently failed
      console.error(`[JobProcessor] Max retries exceeded for job`);
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        status: "failed",
        lastError: `Max retries exceeded. Last error: ${errorMessage}`,
      });

      // Update video status to failed
      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId,
        status: "failed",
        errorMessage: `Analysis failed after ${MAX_RETRY_ATTEMPTS} attempts`,
      });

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
 * Useful for catching up on a backlog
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
        // No more jobs to process
        break;
      }

      if (result.processed) {
        processed++;
      } else {
        failed++;
      }

      // Small delay between jobs to avoid rate limits
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    console.log(`[JobProcessor] Batch complete: ${processed} processed, ${failed} failed`);
    return { processed, failed };
  },
});

/**
 * Recover stuck jobs that have been processing for too long
 * This should be called periodically via cron to auto-recover from failures
 */
export const recoverStuckJobs = action({
  args: {},
  handler: async (ctx): Promise<{ recovered: number; failed: number; checked: number }> => {
    // Get all stuck jobs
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

      // Reset the job
      const result = await ctx.runMutation(internal.analysisJobs.resetStuckJob, {
        jobId: job._id,
        reason: `Job stuck at step "${job.currentStep}" for ${elapsedMinutes} minutes`,
      });

      if (result.action === "requeued") {
        recovered++;

        // Also reset the video status so it can be processed again
        await ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId: job.videoId,
          status: "pending",
        });

        console.log(`[JobProcessor] Requeued job (attempt ${result.attempts})`);
      } else if (result.action === "marked_failed") {
        failed++;

        // Mark the video as failed too
        await ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId: job.videoId,
          status: "failed",
          errorMessage: `Analysis failed after multiple recovery attempts`,
        });

        console.log(`[JobProcessor] Marked job as permanently failed`);
      }
    }

    console.log(`[JobProcessor] Recovery complete: ${recovered} recovered, ${failed} marked failed`);
    return { recovered, failed, checked: stuckJobs.length };
  },
});

/**
 * Trigger analysis for a specific video
 * Use this to manually kick off analysis
 * FIXED: Now processes the specific video instead of picking from queue
 */
export const triggerAnalysis = action({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (ctx, args): Promise<{ processed: boolean; videoId?: string; error?: string; success?: boolean; message?: string }> => {
    const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId: args.videoId });
    if (!video) {
      throw new Error("Video not found");
    }

    // Check if already completed
    if (video.status === "completed") {
      return { processed: true, success: true, message: "Already analyzed" };
    }

    // Check if already being processed
    if (video.status === "analyzing") {
      return { processed: false, message: "Already being analyzed" };
    }

    // Get the job for this specific video
    const job = await ctx.runQuery(internal.analysisJobs.getJobByVideoInternal, { videoId: args.videoId });
    if (!job) {
      // Create a job if one doesn't exist
      await ctx.runMutation(internal.analysisJobs.createJob, { videoId: args.videoId });
    }

    // Update video status
    await ctx.runMutation(internal.videos.updateVideoStatus, {
      videoId: args.videoId,
      status: "analyzing",
    });

    try {
      // Mark job as started
      const currentJob = await ctx.runQuery(internal.analysisJobs.getJobByVideoInternal, { videoId: args.videoId });
      if (currentJob) {
        await ctx.runMutation(internal.analysisJobs.markJobStarted, { jobId: currentJob._id });
      }

      // Fetch transcript if needed
      if (!video.transcriptText) {
        await ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId: args.videoId,
          currentStep: "fetching_transcript",
        });

        const transcriptResult = await ctx.runAction(api.transcripts.fetchTranscript, { videoId: args.videoId });
        if (!transcriptResult.success) {
          throw new Error(transcriptResult.error || "Failed to fetch transcript");
        }
      }

      // Run the analysis pipeline directly on THIS video
      const runAnalysisRef = internal["agents/analyzeVideo" as keyof typeof internal] as unknown as { runAnalysis: RunAnalysisRef };
      const analysisResult = await ctx.runAction(runAnalysisRef.runAnalysis, {
        videoId: args.videoId,
        skipVerifier: false,
      });

      if (!analysisResult.success) {
        throw new Error(analysisResult.error || "Analysis failed");
      }

      // Update channel metrics if channel exists
      const updatedVideo = await ctx.runQuery(internal.videos.getVideoInternal, { videoId: args.videoId });
      if (updatedVideo?.channelId) {
        await ctx.runMutation(internal.channels.updateChannelMetrics, {
          channelId: updatedVideo.channelId,
        });
      }

      return { processed: true, videoId: args.videoId, success: true };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : JSON.stringify(error);

      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId: args.videoId,
        status: "failed",
        lastError: errorMessage,
      });

      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId: args.videoId,
        status: "failed",
        errorMessage,
      });

      return { processed: false, videoId: args.videoId, error: errorMessage };
    }
  },
});
