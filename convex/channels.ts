import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { computeChannelMetrics } from "./domain/scoring";

export const getChannel = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.channelId);
  },
});

export const getChannelByYtId = query({
  args: { ytChannelId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();
  },
});

export const getChannelByHandle = query({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    const normalizedHandle = args.handle.replace(/^@/, "");
    return await ctx.db
      .query("channels")
      .withIndex("by_handle", (q) => q.eq("ytHandle", normalizedHandle))
      .first();
  },
});

export const listChannelsBySubstance = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    return await ctx.db
      .query("channels")
      .withIndex("by_substance_score")
      .order("desc")
      .take(limit);
  },
});

export const getOrCreateChannel = mutation({
  args: {
    ytChannelId: v.string(),
    name: v.string(),
    ytHandle: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();

    if (existing) {
      return existing._id;
    }

    return await ctx.db.insert("channels", {
      ytChannelId: args.ytChannelId,
      name: args.name,
      ytHandle: args.ytHandle,
      thumbnailUrl: args.thumbnailUrl,
      totalVideosAnalyzed: 0,
      createdAt: Date.now(),
    });
  },
});

export const getOrCreateChannelInternal = internalMutation({
  args: {
    ytChannelId: v.string(),
    name: v.string(),
    ytHandle: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();

    if (existing) {
      return existing._id;
    }

    return await ctx.db.insert("channels", {
      ytChannelId: args.ytChannelId,
      name: args.name,
      ytHandle: args.ytHandle,
      thumbnailUrl: args.thumbnailUrl,
      totalVideosAnalyzed: 0,
      createdAt: Date.now(),
    });
  },
});

const MAX_CHANNEL_VIDEO_SCAN = 400;
const MAX_CHANNEL_VIDEOS_FOR_METRICS = 200;
const MAX_CHANNEL_NUGGETS_FOR_METRICS = 500;

export const updateChannelMetrics = internalMutation({
  args: {
    channelId: v.id("channels"),
  },
  handler: async (ctx, args) => {
    const channel = await ctx.db.get(args.channelId);
    if (!channel) return;

    // Strictly cap index scan before status filtering so channels with many non-completed
    // videos can never blow Convex's per-transaction document read limit.
    const recentVideos = await ctx.db
      .query("videos")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .order("desc")
      .take(MAX_CHANNEL_VIDEO_SCAN);

    const videos = recentVideos
      .filter((video) => video.status === "completed")
      .slice(0, MAX_CHANNEL_VIDEOS_FOR_METRICS);

    if (videos.length === 0) return;

    // Sort by analyzedAt descending (most recent first)
    const sortedVideos = videos.sort((a, b) => (b.analyzedAt ?? 0) - (a.analyzedAt ?? 0));

    // Fetch LATEST analysis per video (desc order matches analyses.getAnalysisByVideo)
    const analyses = await Promise.all(
      sortedVideos.map((video) =>
        ctx.db
          .query("analyses")
          .withIndex("by_video", (q) => q.eq("videoId", video._id))
          .order("desc")
          .first()
      )
    );

    const validAnalyses = analyses.filter((a): a is NonNullable<typeof a> => a !== null);
    if (validAnalyses.length === 0) return;

    const nuggets = await ctx.db
      .query("nuggets")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .order("desc")
      .take(MAX_CHANNEL_NUGGETS_FOR_METRICS);

    const metrics = computeChannelMetrics({
      analysesMostRecentFirst: validAnalyses,
      nuggetInsights: nuggets.map((n) => n.insight),
    });

    if (!metrics) return;

    await ctx.db.patch(args.channelId, {
      avgDeceptionScore: metrics.avgDeceptionScore,
      avgSubstanceScore: metrics.avgSubstanceScore,
      totalVideosAnalyzed: metrics.totalVideosAnalyzed,
      lastAnalyzedAt: Date.now(),
      substanceTrend: metrics.substanceTrend,
      topRepeatedPhrases: metrics.topRepeatedPhrases,
    });
  },
});
