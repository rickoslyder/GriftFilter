import { v } from "convex/values";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { TIER_LIMITS, type Tier } from "./users";

// Extract YouTube video ID from various URL formats
function extractYouTubeId(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([^&\n?#]+)/,
    /^([a-zA-Z0-9_-]{11})$/, // Direct video ID
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}

export const submitVideo = mutation({
  args: {
    url: v.string(),
    requestedBy: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const ytVideoId = extractYouTubeId(args.url);
    if (!ytVideoId) {
      throw new Error("Invalid YouTube URL");
    }

    // Check user tier limits (if user is specified)
    let userTier: Tier = "free";
    let priority: number = TIER_LIMITS.free.priority;

    if (args.requestedBy) {
      const user = await ctx.db.get(args.requestedBy);
      if (user) {
        userTier = user.tier;
        priority = TIER_LIMITS[userTier].priority as number;

        // Check monthly limit
        const limits = TIER_LIMITS[userTier];
        if (user.videosAnalyzedThisMonth >= limits.videosPerMonth) {
          throw new Error(
            `Monthly limit reached (${limits.videosPerMonth} videos). Upgrade your plan to analyze more videos.`
          );
        }
      }
    }

    // Check if video already exists
    const existing = await ctx.db
      .query("videos")
      .withIndex("by_yt_video_id", (q) => q.eq("ytVideoId", ytVideoId))
      .first();

    if (existing) {
      // CRITICAL FIX: Check if job exists and handle accordingly
      const existingJob = await ctx.db
        .query("analysisJobs")
        .withIndex("by_video", (q) => q.eq("videoId", existing._id))
        .first();

      // If no job exists or job failed, create/reset job to allow retry
      if (!existingJob) {
        await ctx.db.insert("analysisJobs", {
          videoId: existing._id,
          status: "queued",
          attempts: 0,
          priority,
          createdAt: Date.now(),
        });
        return { videoId: existing._id, alreadyExists: true, jobCreated: true };
      }

      // If job failed, reset it
      if (existingJob.status === "failed") {
        await ctx.db.patch(existingJob._id, {
          status: "queued",
          attempts: 0,
          priority,
          lastError: undefined,
          currentStep: undefined,
          startedAt: undefined,
          completedAt: undefined,
        });
        // Also reset video status
        await ctx.db.patch(existing._id, {
          status: "pending",
          errorMessage: undefined,
        });
        return { videoId: existing._id, alreadyExists: true, jobReset: true };
      }

      return { videoId: existing._id, alreadyExists: true };
    }

    // Create video record
    const videoId = await ctx.db.insert("videos", {
      ytVideoId,
      url: args.url,
      title: "Loading...", // Will be updated when transcript is fetched
      hasTimestamps: false,
      status: "pending",
      isPublic: true, // Public by default per user preference
      requestedBy: args.requestedBy,
      createdAt: Date.now(),
    });

    // Create analysis job with tier-based priority
    await ctx.db.insert("analysisJobs", {
      videoId,
      status: "queued",
      attempts: 0,
      priority,
      createdAt: Date.now(),
    });

    return { videoId, alreadyExists: false };
  },
});

export const getVideo = query({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.videoId);
  },
});

export const getVideoByYtId = query({
  args: { ytVideoId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("videos")
      .withIndex("by_yt_video_id", (q) => q.eq("ytVideoId", args.ytVideoId))
      .first();
  },
});

export const listRecentVideos = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    return await ctx.db
      .query("videos")
      .withIndex("by_public", (q) => q.eq("isPublic", true))
      .order("desc")
      .take(limit);
  },
});

// Combined query to fetch videos with their analyses in a single query handler
// This eliminates the N+1 pattern where each VideoCard fetched its own analysis
export const listRecentVideosWithAnalyses = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    const videos = await ctx.db
      .query("videos")
      .withIndex("by_public", (q) => q.eq("isPublic", true))
      .order("desc")
      .take(limit);

    // Fetch analyses in parallel within the same query handler
    // This is still N queries to the DB, but happens server-side in one round-trip
    const results = await Promise.all(
      videos.map(async (video) => {
        const analysis = await ctx.db
          .query("analyses")
          .withIndex("by_video", (q) => q.eq("videoId", video._id))
          .order("desc")
          .first();
        return { video, analysis };
      })
    );

    return results;
  },
});

export const listVideosByChannel = query({
  args: {
    channelId: v.id("channels"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    return await ctx.db
      .query("videos")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .order("desc")
      .take(limit);
  },
});

// Internal queries/mutations for use by actions
export const getVideoInternal = internalQuery({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.videoId);
  },
});

export const updateVideoStatus = internalMutation({
  args: {
    videoId: v.id("videos"),
    status: v.union(
      v.literal("pending"),
      v.literal("fetching_transcript"),
      v.literal("analyzing"),
      v.literal("completed"),
      v.literal("failed")
    ),
    errorMessage: v.optional(v.string()),
    analyzedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { videoId, ...updates } = args;
    await ctx.db.patch(videoId, updates);
  },
});

export const updateVideoMetadata = internalMutation({
  args: {
    videoId: v.id("videos"),
    title: v.string(),
    description: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    duration: v.optional(v.number()),
    channelName: v.optional(v.string()),
    ytChannelId: v.optional(v.string()),
    channelId: v.optional(v.id("channels")),
    transcriptText: v.optional(v.string()),
    hasTimestamps: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { videoId, ...updates } = args;
    await ctx.db.patch(videoId, updates);
  },
});

// Reset video for re-analysis (testing only)
export const resetForReanalysis = mutation({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (ctx, args) => {
    // Reset video status
    await ctx.db.patch(args.videoId, {
      status: "pending",
      errorMessage: undefined,
      analyzedAt: undefined,
    });

    // Find and reset the job
    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (job) {
      await ctx.db.patch(job._id, {
        status: "queued",
        attempts: 0,
        lastError: undefined,
        currentStep: undefined,
        startedAt: undefined,
        completedAt: undefined,
      });
    }

    // Delete existing analysis to get fresh results
    const analysis = await ctx.db
      .query("analyses")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();
    if (analysis) {
      await ctx.db.delete(analysis._id);
    }

    return { reset: true };
  },
});

// Refetch metadata for a video (useful for fixing "Loading..." titles)
// Note: This needs to be in transcripts.ts as an action since it uses fetch
