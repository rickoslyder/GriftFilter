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
    // Get all analyzed videos for this channel, ordered by analyzedAt
    const videos = await ctx.db
      .query("videos")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .filter((q) => q.eq(q.field("status"), "completed"))
      .collect();

    if (videos.length === 0) return;

    // Sort by analyzedAt descending (most recent first)
    const sortedVideos = videos.sort((a, b) => (b.analyzedAt ?? 0) - (a.analyzedAt ?? 0));

    // Get analyses for these videos
    const analyses = await Promise.all(
      sortedVideos.map((v) =>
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

    // Calculate substance trend (compare last 3 videos vs previous 3)
    let substanceTrend: string | undefined;
    if (validAnalyses.length >= 4) {
      const recentAnalyses = validAnalyses.slice(0, Math.min(3, validAnalyses.length));
      const olderAnalyses = validAnalyses.slice(3, Math.min(6, validAnalyses.length));

      if (olderAnalyses.length > 0) {
        const recentAvg = recentAnalyses.reduce((sum, a) => sum + a.substanceScore, 0) / recentAnalyses.length;
        const olderAvg = olderAnalyses.reduce((sum, a) => sum + a.substanceScore, 0) / olderAnalyses.length;
        const delta = recentAvg - olderAvg;

        if (delta > 10) {
          substanceTrend = "improving";
        } else if (delta < -10) {
          substanceTrend = "declining";
        } else {
          substanceTrend = "stable";
        }
      }
    }

    // Extract top repeated phrases from nuggets across all channel videos
    const nuggets = await ctx.db
      .query("nuggets")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .collect();

    let topRepeatedPhrases: string | undefined;
    if (nuggets.length > 0) {
      // Simple word frequency analysis on nugget insights
      const wordFrequency: Record<string, number> = {};
      const stopWords = new Set([
        "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
        "of", "with", "by", "from", "as", "is", "was", "are", "were", "been",
        "be", "have", "has", "had", "do", "does", "did", "will", "would",
        "could", "should", "may", "might", "must", "shall", "can", "need",
        "it", "its", "this", "that", "these", "those", "i", "you", "he",
        "she", "we", "they", "what", "which", "who", "when", "where", "why",
        "how", "all", "each", "every", "both", "few", "more", "most", "other",
        "some", "such", "no", "not", "only", "own", "same", "so", "than",
        "too", "very", "just", "your", "their", "our", "my", "his", "her"
      ]);

      for (const nugget of nuggets) {
        // Extract words from insight text
        const words = nugget.insight
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, "")
          .split(/\s+/)
          .filter((word) => word.length > 3 && !stopWords.has(word));

        for (const word of words) {
          wordFrequency[word] = (wordFrequency[word] || 0) + 1;
        }
      }

      // Get top 5 repeated words (appearing more than once)
      const sortedWords = Object.entries(wordFrequency)
        .filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([word, count]) => `${word} (${count})`);

      if (sortedWords.length > 0) {
        topRepeatedPhrases = sortedWords.join(", ");
      }
    }

    // Update channel
    await ctx.db.patch(args.channelId, {
      avgDeceptionScore: Math.round(avgDeceptionScore),
      avgSubstanceScore: Math.round(avgSubstanceScore),
      totalVideosAnalyzed: validAnalyses.length,
      lastAnalyzedAt: Date.now(),
      substanceTrend,
      topRepeatedPhrases,
    });
  },
});
