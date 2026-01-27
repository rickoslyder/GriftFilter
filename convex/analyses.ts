import { v } from "convex/values";
import { query, internalMutation } from "./_generated/server";

export const getAnalysisByVideo = query({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    // Get most recent analysis (in case of re-runs)
    return await ctx.db
      .query("analyses")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .order("desc")
      .first();
  },
});

export const getAnalysis = query({
  args: { analysisId: v.id("analyses") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.analysisId);
  },
});

export const listTopGrifters = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    const analyses = await ctx.db
      .query("analyses")
      .withIndex("by_deception_score")
      .order("desc")
      .take(limit);

    // Fetch associated videos
    const results = await Promise.all(
      analyses.map(async (analysis) => {
        const video = await ctx.db.get(analysis.videoId);
        return { analysis, video };
      })
    );

    return results.filter((r) => r.video?.isPublic);
  },
});

export const listMostSubstantive = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    const analyses = await ctx.db
      .query("analyses")
      .withIndex("by_substance_score")
      .order("desc")
      .take(limit);

    const results = await Promise.all(
      analyses.map(async (analysis) => {
        const video = await ctx.db.get(analysis.videoId);
        return { analysis, video };
      })
    );

    return results.filter((r) => r.video?.isPublic);
  },
});

export const createAnalysis = internalMutation({
  args: {
    videoId: v.id("videos"),
    overallTake: v.string(),
    misleadingPoints: v.string(),
    validNuggetsRaw: v.string(),
    hardPartsSkipped: v.string(),
    deceptionScore: v.number(),
    substanceScore: v.number(),
    noveltyScore: v.optional(v.number()),
    rigorScore: v.optional(v.number()),
    marketingRatio: v.optional(v.number()),
    actionPlaybook: v.optional(v.string()),
    checklists: v.optional(v.string()),
    templates: v.optional(v.string()),
    whatToIgnore: v.optional(v.string()),
    verifierCorrections: v.optional(v.string()),
    fairTake: v.optional(v.string()),
    // Cost & token tracking
    modelsUsed: v.optional(v.string()),
    totalTokensUsed: v.optional(v.number()),
    totalCost: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const analysisId = await ctx.db.insert("analyses", {
      ...args,
      createdAt: Date.now(),
      completedAt: Date.now(),
    });
    return analysisId;
  },
});
