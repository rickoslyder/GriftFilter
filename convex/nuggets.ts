import { v } from "convex/values";
import { query, internalMutation } from "./_generated/server";

export const getNuggetsByVideo = query({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("nuggets")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .collect();
  },
});

export const getNuggetsByChannel = query({
  args: {
    channelId: v.id("channels"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    return await ctx.db
      .query("nuggets")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .order("desc")
      .take(limit);
  },
});

export const getNuggetsByCategory = query({
  args: {
    category: v.union(
      v.literal("tactic"),
      v.literal("tool"),
      v.literal("framework"),
      v.literal("principle"),
      v.literal("warning"),
      v.literal("template"),
      v.literal("checklist"),
      v.literal("other")
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    return await ctx.db
      .query("nuggets")
      .withIndex("by_category", (q) => q.eq("category", args.category))
      .order("desc")
      .take(limit);
  },
});

export const getHighConfidenceNuggets = query({
  args: {
    minConfidence: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const minConfidence = args.minConfidence ?? 0.8;
    const limit = args.limit ?? 50;

    // Get nuggets and filter by confidence
    const nuggets = await ctx.db
      .query("nuggets")
      .withIndex("by_confidence")
      .order("desc")
      .take(limit * 2); // Get more to account for filtering

    return nuggets.filter((n) => n.confidence >= minConfidence).slice(0, limit);
  },
});

// Categorize nugget based on content
function categorizeNugget(insight: string): "tactic" | "tool" | "framework" | "principle" | "warning" | "template" | "checklist" | "other" {
  const lower = insight.toLowerCase();

  if (lower.includes("template") || lower.includes("script") || lower.includes("copy this")) {
    return "template";
  }
  if (lower.includes("checklist") || lower.includes("steps") || lower.includes("process")) {
    return "checklist";
  }
  if (lower.includes("warning") || lower.includes("avoid") || lower.includes("don't") || lower.includes("mistake")) {
    return "warning";
  }
  if (lower.includes("framework") || lower.includes("model") || lower.includes("system")) {
    return "framework";
  }
  if (lower.includes("principle") || lower.includes("rule") || lower.includes("always") || lower.includes("never")) {
    return "principle";
  }
  if (lower.includes("tool") || lower.includes("software") || lower.includes("app") || lower.includes("use ")) {
    return "tool";
  }
  if (lower.includes("tactic") || lower.includes("strategy") || lower.includes("technique") || lower.includes("hack")) {
    return "tactic";
  }

  return "other";
}

export const createNuggetsFromAnalysis = internalMutation({
  args: {
    videoId: v.id("videos"),
    analysisId: v.id("analyses"),
    nuggets: v.array(
      v.object({
        insight: v.string(),
        quote: v.string(),
        timestamp: v.optional(v.string()),
        conditions_when_true: v.string(),
        confidence: v.number(),
      })
    ),
    extractorOutput: v.optional(
      v.object({
        tools: v.array(
          v.object({
            tool: v.string(),
            purpose: v.string(),
            alternatives: v.array(v.string()),
            pricing: v.string(),
          })
        ),
        principles: v.array(
          v.object({
            principle: v.string(),
            explanation: v.string(),
            application: v.string(),
          })
        ),
      })
    ),
  },
  handler: async (ctx, args) => {
    const video = await ctx.db.get(args.videoId);
    const channelId = video?.channelId;

    // Collect all insert operations into a single array
    const insertPromises = [];

    // Create nugget records from critic's valid_nuggets
    for (const nugget of args.nuggets) {
      insertPromises.push(
        ctx.db.insert("nuggets", {
          videoId: args.videoId,
          analysisId: args.analysisId,
          channelId,
          insight: nugget.insight,
          category: categorizeNugget(nugget.insight),
          sourceQuote: nugget.quote,
          timestamp: nugget.timestamp,
          conditionsWhenTrue: nugget.conditions_when_true,
          confidence: nugget.confidence,
          isVerified: false,
          createdAt: Date.now(),
        })
      );
    }

    // Create additional nuggets from extractor's tools and principles
    if (args.extractorOutput) {
      for (const tool of args.extractorOutput.tools) {
        insertPromises.push(
          ctx.db.insert("nuggets", {
            videoId: args.videoId,
            analysisId: args.analysisId,
            channelId,
            insight: `Tool: ${tool.tool} - ${tool.purpose}`,
            category: "tool",
            conditionsWhenTrue: `Pricing: ${tool.pricing}. Alternatives: ${tool.alternatives.join(", ")}`,
            confidence: 0.9, // Tools are usually concrete
            isVerified: false,
            createdAt: Date.now(),
          })
        );
      }

      for (const principle of args.extractorOutput.principles) {
        insertPromises.push(
          ctx.db.insert("nuggets", {
            videoId: args.videoId,
            analysisId: args.analysisId,
            channelId,
            insight: principle.principle,
            category: "principle",
            conditionsWhenTrue: `${principle.explanation} Application: ${principle.application}`,
            confidence: 0.7, // Principles are more subjective
            isVerified: false,
            createdAt: Date.now(),
          })
        );
      }
    }

    // Execute all inserts in parallel
    await Promise.all(insertPromises);
  },
});
