import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery } from "./_generated/server";

export const getJobByVideo = query({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();
  },
});

// Internal version for use in actions
export const getJobByVideoInternal = internalQuery({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();
  },
});

// Create a new job for a video
export const createJob = internalMutation({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    // Check if job already exists (prevent duplicates)
    const existing = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (existing) {
      return existing._id;
    }

    return await ctx.db.insert("analysisJobs", {
      videoId: args.videoId,
      status: "queued",
      priority: 0,
      attempts: 0,
      createdAt: Date.now(),
    });
  },
});

export const getNextQueuedJob = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("desc") // Higher priority first
      .first();
  },
});

export const updateStatus = internalMutation({
  args: {
    videoId: v.id("videos"),
    status: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("processing"),
        v.literal("completed"),
        v.literal("failed")
      )
    ),
    currentStep: v.optional(
      v.union(
        v.literal("fetching_transcript"),
        v.literal("running_critic"),
        v.literal("running_extractor"),
        v.literal("running_verifier"),
        v.literal("indexing_nuggets")
      )
    ),
    lastError: v.optional(v.string()),
    agentThreadId: v.optional(v.string()),
    lastCheckpoint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { videoId, ...updates } = args;

    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", videoId))
      .first();

    if (!job) {
      throw new Error("Job not found for video");
    }

    const patchData: Record<string, unknown> = {};

    if (updates.status !== undefined) {
      patchData.status = updates.status;
      if (updates.status === "processing" && !job.startedAt) {
        patchData.startedAt = Date.now();
      }
      if (updates.status === "completed" || updates.status === "failed") {
        patchData.completedAt = Date.now();
      }
    }

    if (updates.currentStep !== undefined) {
      patchData.currentStep = updates.currentStep;
    }

    if (updates.lastError !== undefined) {
      patchData.lastError = updates.lastError;
      patchData.attempts = job.attempts + 1;
    }

    if (updates.agentThreadId !== undefined) {
      patchData.agentThreadId = updates.agentThreadId;
    }

    if (updates.lastCheckpoint !== undefined) {
      patchData.lastCheckpoint = updates.lastCheckpoint;
    }

    await ctx.db.patch(job._id, patchData);
  },
});

export const markJobStarted = internalMutation({
  args: { jobId: v.id("analysisJobs") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.jobId, {
      status: "processing",
      startedAt: Date.now(),
    });
  },
});

// ============================================
// STUCK JOB DETECTION & RECOVERY
// ============================================

// Job is considered stuck if it's been processing for longer than this
const STUCK_JOB_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes

// Maximum number of recovery attempts before marking as permanently failed
const MAX_RECOVERY_ATTEMPTS = 2;

/**
 * Find jobs that have been processing for too long (likely stuck)
 * A job is considered stuck if:
 * - Status is "processing"
 * - startedAt is more than STUCK_JOB_THRESHOLD_MS ago
 */
export const getStuckJobs = internalQuery({
  args: {},
  handler: async (ctx) => {
    const cutoffTime = Date.now() - STUCK_JOB_THRESHOLD_MS;

    // Get all processing jobs
    const processingJobs = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "processing"))
      .collect();

    // Filter to those that started before the cutoff
    return processingJobs.filter(
      (job) => job.startedAt && job.startedAt < cutoffTime
    );
  },
});

/**
 * Reset a stuck job for retry
 * Increments attempts and either requeues or marks as failed
 */
export const resetStuckJob = internalMutation({
  args: {
    jobId: v.id("analysisJobs"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return { success: false, error: "Job not found" };
    }

    const newAttempts = job.attempts + 1;

    if (newAttempts > MAX_RECOVERY_ATTEMPTS) {
      // Too many failures - mark as permanently failed
      await ctx.db.patch(args.jobId, {
        status: "failed",
        completedAt: Date.now(),
        lastError: `Job stuck and exceeded max recovery attempts (${MAX_RECOVERY_ATTEMPTS}). Last reason: ${args.reason}`,
        attempts: newAttempts,
      });

      return { success: true, action: "marked_failed", attempts: newAttempts };
    }

    // Requeue for retry
    await ctx.db.patch(args.jobId, {
      status: "queued",
      startedAt: undefined,
      currentStep: undefined,
      lastError: `Recovery attempt ${newAttempts}: ${args.reason}`,
      attempts: newAttempts,
    });

    return { success: true, action: "requeued", attempts: newAttempts };
  },
});

/**
 * Get summary stats about job health
 */
export const getJobHealthStats = query({
  args: {},
  handler: async (ctx) => {
    const cutoffTime = Date.now() - STUCK_JOB_THRESHOLD_MS;

    const [queued, processing, completed, failed] = await Promise.all([
      ctx.db.query("analysisJobs").withIndex("by_status", (q) => q.eq("status", "queued")).collect(),
      ctx.db.query("analysisJobs").withIndex("by_status", (q) => q.eq("status", "processing")).collect(),
      ctx.db.query("analysisJobs").withIndex("by_status", (q) => q.eq("status", "completed")).collect(),
      ctx.db.query("analysisJobs").withIndex("by_status", (q) => q.eq("status", "failed")).collect(),
    ]);

    const stuckCount = processing.filter(
      (job) => job.startedAt && job.startedAt < cutoffTime
    ).length;

    return {
      queued: queued.length,
      processing: processing.length,
      completed: completed.length,
      failed: failed.length,
      stuck: stuckCount,
      thresholdMinutes: STUCK_JOB_THRESHOLD_MS / 60000,
    };
  },
});

/**
 * List all failed jobs with their video IDs
 */
export const listFailedJobs = query({
  args: {},
  handler: async (ctx) => {
    const failed = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();
    return failed;
  },
});

/**
 * Reset all failed jobs back to queued status
 */
export const resetAllFailedJobs = mutation({
  args: {},
  handler: async (ctx) => {
    const failed = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();

    const results = [];
    for (const job of failed) {
      // Reset the job
      await ctx.db.patch(job._id, {
        status: "queued",
        attempts: 0,
        lastError: undefined,
        currentStep: undefined,
        startedAt: undefined,
        completedAt: undefined,
      });

      // Reset the video status too
      await ctx.db.patch(job.videoId, {
        status: "pending",
        errorMessage: undefined,
      });

      results.push({ jobId: job._id, videoId: job.videoId });
    }

    return { reset: results.length, jobs: results };
  },
});
