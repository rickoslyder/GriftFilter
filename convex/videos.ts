import { v } from "convex/values";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import { TIER_LIMITS, type Tier } from "./users";
import { extractYouTubeId } from "./domain/analysisLifecycle";
import {
  createInitialJobForVideo,
  reconcileExistingVideoJob,
  resetVideoAndJobAtomically,
} from "./analysisJobs";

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
      return await reconcileExistingVideoJob(ctx, existing._id, priority);
    }

    // Create video record
    const videoId = await ctx.db.insert("videos", {
      ytVideoId,
      url: args.url.trim(),
      title: "Loading...", // Will be updated when transcript is fetched
      hasTimestamps: false,
      status: "pending",
      isPublic: true, // Public by default per user preference
      requestedBy: args.requestedBy,
      createdAt: Date.now(),
    });

    // Delegate analysis job creation to canonical job owner
    await createInitialJobForVideo(ctx, videoId, priority);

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

export const resolveVideoByRawIdInternal = internalQuery({
  args: { rawVideoId: v.string() },
  handler: async (ctx, args) => {
    const videoId = ctx.db.normalizeId("videos", args.rawVideoId);
    if (!videoId) {
      return { validId: false as const };
    }
    const video = await ctx.db.get(videoId);
    return { validId: true as const, videoId, video };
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
    const existing = await ctx.db.get(videoId);
    if (!existing) return;
    // Never allow a background status update to clobber a completed video
    if (existing.status === "completed" && updates.status !== "completed") {
      return;
    }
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
    transcriptStorageId: v.optional(v.id("_storage")),
    hasTimestamps: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { videoId, ...updates } = args;
    await ctx.db.patch(videoId, updates);
  },
});

// Reset video for re-analysis (delegates atomically to canonical job owner)
export const resetForReanalysis = mutation({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (ctx, args) => {
    return await resetVideoAndJobAtomically(ctx, args.videoId);
  },
});
