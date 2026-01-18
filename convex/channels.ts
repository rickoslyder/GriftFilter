import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery } from "./_generated/server";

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
    // Normalize handle (remove @ if present)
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
    // Check if channel exists
    const existing = await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();

    if (existing) {
      return existing._id;
    }

    // Create new channel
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

// Internal version for use in actions
export const getOrCreateChannelInternal = internalMutation({
  args: {
    ytChannelId: v.string(),
    name: v.string(),
    ytHandle: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Check if channel exists
    const existing = await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();

    if (existing) {
      return existing._id;
    }

    // Create new channel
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

export const updateChannelMetrics = internalMutation({
  args: {
    channelId: v.id("channels"),
  },
  handler: async (ctx, args) => {
    // Get all analyzed videos for this channel
    const videos = await ctx.db
      .query("videos")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .filter((q) => q.eq(q.field("status"), "completed"))
      .collect();

    if (videos.length === 0) return;

    // Get analyses for these videos
    const analyses = await Promise.all(
      videos.map((v) =>
        ctx.db
          .query("analyses")
          .withIndex("by_video", (q) => q.eq("videoId", v._id))
          .first()
      )
    );

    const validAnalyses = analyses.filter((a): a is NonNullable<typeof a> => a !== null);

    if (validAnalyses.length === 0) return;

    // Calculate averages
    const avgDeceptionScore =
      validAnalyses.reduce((sum, a) => sum + a.deceptionScore, 0) / validAnalyses.length;
    const avgSubstanceScore =
      validAnalyses.reduce((sum, a) => sum + a.substanceScore, 0) / validAnalyses.length;

    // Update channel
    await ctx.db.patch(args.channelId, {
      avgDeceptionScore: Math.round(avgDeceptionScore),
      avgSubstanceScore: Math.round(avgSubstanceScore),
      totalVideosAnalyzed: validAnalyses.length,
      lastAnalyzedAt: Date.now(),
    });
  },
});
