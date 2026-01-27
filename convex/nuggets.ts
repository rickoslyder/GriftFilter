import { v } from "convex/values";
import { query, action, internalMutation, internalAction } from "./_generated/server";
import { internal, api } from "./_generated/api";
import type { Id, Doc } from "./_generated/dataModel";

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

// ============================================
// VECTOR SEARCH
// ============================================

/**
 * Generate embedding for a text using OpenAI's API
 * This is an internal action that requires OPENAI_API_KEY
 */
export const generateEmbedding = internalAction({
  args: { text: v.string() },
  handler: async (_, args): Promise<number[]> => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY not configured. Vector search requires OpenAI API key.");
    }

    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: args.text,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${error}`);
    }

    const data = await response.json();
    return data.data[0].embedding;
  },
});

/**
 * Update a nugget's embedding
 */
export const updateNuggetEmbedding = internalMutation({
  args: {
    nuggetId: v.id("nuggets"),
    embedding: v.array(v.float64()),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.nuggetId, {
      embedding: args.embedding,
    });
  },
});

/**
 * Generate embeddings for nuggets that don't have them yet
 * Run this periodically or after analysis to enable semantic search
 */
export const generateMissingEmbeddings = action({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ processed: number; errors: number }> => {
    const limit = args.limit ?? 50;
    let processed = 0;
    let errors = 0;

    // Get nuggets without embeddings
    const nuggets = await ctx.runQuery(api.nuggets.getNuggetsWithoutEmbeddings, { limit });

    for (const nugget of nuggets) {
      try {
        // Generate embedding from insight text + conditions
        const textToEmbed = `${nugget.insight}. ${nugget.conditionsWhenTrue || ""}`.trim();
        const embedding = await ctx.runAction(internal.nuggets.generateEmbedding, {
          text: textToEmbed,
        });

        // Store embedding
        await ctx.runMutation(internal.nuggets.updateNuggetEmbedding, {
          nuggetId: nugget._id,
          embedding,
        });

        processed++;

        // Rate limiting - OpenAI has rate limits
        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (err) {
        console.error(`[Embeddings] Failed to generate embedding for nugget ${nugget._id}:`, err);
        errors++;
      }
    }

    return { processed, errors };
  },
});

/**
 * Get nuggets without embeddings (for batch processing)
 */
export const getNuggetsWithoutEmbeddings = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    const nuggets = await ctx.db.query("nuggets").take(limit * 3);

    // Filter to only those without embeddings
    return nuggets.filter((n) => !n.embedding).slice(0, limit);
  },
});

/**
 * Semantic search for nuggets similar to a query
 */
export const semanticSearch = action({
  args: {
    query: v.string(),
    limit: v.optional(v.number()),
    categoryFilter: v.optional(
      v.union(
        v.literal("tactic"),
        v.literal("tool"),
        v.literal("framework"),
        v.literal("principle"),
        v.literal("warning"),
        v.literal("template"),
        v.literal("checklist"),
        v.literal("other")
      )
    ),
    channelFilter: v.optional(v.id("channels")),
  },
  handler: async (ctx, args): Promise<Array<Doc<"nuggets"> & { score: number }>> => {
    const limit = args.limit ?? 10;

    // Generate embedding for the search query
    const queryEmbedding: number[] = await ctx.runAction(internal.nuggets.generateEmbedding, {
      text: args.query,
    });

    // Perform vector search
    // Note: Convex vector search only supports filtering on a single field at a time
    // We filter by category in the search and by channelId in post-processing
    const searchLimit = args.channelFilter ? limit * 3 : limit; // Get more results if we need to filter by channel
    const results = await ctx.vectorSearch("nuggets", "by_embedding", {
      vector: queryEmbedding,
      limit: searchLimit,
      filter: args.categoryFilter
        ? (q) => q.eq("category", args.categoryFilter!)
        : undefined,
    });

    // Fetch full nugget documents and apply channel filter if needed
    const nuggets = await Promise.all(
      results.map(async (result: { _id: Id<"nuggets">; _score: number }) => {
        const nugget = await ctx.runQuery(api.nuggets.getNugget, { nuggetId: result._id });
        if (!nugget) return null;
        // Apply channel filter in post-processing
        if (args.channelFilter && nugget.channelId !== args.channelFilter) {
          return null;
        }
        return {
          ...nugget,
          score: result._score,
        };
      })
    );

    return nuggets.filter((n): n is NonNullable<typeof n> => n !== null).slice(0, limit);
  },
});

/**
 * Get a single nugget by ID
 */
export const getNugget = query({
  args: { nuggetId: v.id("nuggets") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.nuggetId);
  },
});
