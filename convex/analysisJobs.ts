import { v } from "convex/values";
import { query, internalMutation, internalQuery } from "./_generated/server";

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
