import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // ============================================
  // USERS
  // ============================================
  users: defineTable({
    tokenIdentifier: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    tier: v.union(
      v.literal("free"),
      v.literal("pro"),
      v.literal("power"),
      v.literal("team")
    ),
    videosAnalyzedThisMonth: v.number(),
    videosAnalyzedLifetime: v.number(),
    createdAt: v.number(),
    lastActiveAt: v.number(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  // ============================================
  // CHANNELS
  // ============================================
  channels: defineTable({
    ytChannelId: v.string(),
    ytHandle: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    subscriberCount: v.optional(v.number()),
    avgSubstanceScore: v.optional(v.number()),
    avgDeceptionScore: v.optional(v.number()),
    totalVideosAnalyzed: v.number(),
    substanceTrend: v.optional(v.string()),
    topRepeatedPhrases: v.optional(v.string()),
    createdAt: v.number(),
    lastAnalyzedAt: v.optional(v.number()),
  })
    .index("by_yt_channel_id", ["ytChannelId"])
    .index("by_handle", ["ytHandle"])
    .index("by_substance_score", ["avgSubstanceScore"]),

  // ============================================
  // VIDEOS
  // ============================================
  videos: defineTable({
    ytVideoId: v.string(),
    url: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    duration: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    viewCount: v.optional(v.number()),
    channelId: v.optional(v.id("channels")),
    ytChannelId: v.optional(v.string()),
    channelName: v.optional(v.string()),
    transcriptStorageId: v.optional(v.id("_storage")),
    transcriptText: v.optional(v.string()),
    hasTimestamps: v.boolean(),
    status: v.union(
      v.literal("pending"),
      v.literal("fetching_transcript"),
      v.literal("analyzing"),
      v.literal("completed"),
      v.literal("failed")
    ),
    errorMessage: v.optional(v.string()),
    requestedBy: v.optional(v.id("users")),
    isPublic: v.boolean(),
    createdAt: v.number(),
    analyzedAt: v.optional(v.number()),
  })
    .index("by_yt_video_id", ["ytVideoId"])
    .index("by_channel", ["channelId"])
    .index("by_status", ["status"])
    .index("by_user", ["requestedBy"])
    .index("by_public", ["isPublic", "analyzedAt"]),

  // ============================================
  // ANALYSES
  // ============================================
  analyses: defineTable({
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
    rawCriticOutput: v.optional(v.id("_storage")),
    rawExtractorOutput: v.optional(v.id("_storage")),
    rawVerifierOutput: v.optional(v.id("_storage")),
    modelsUsed: v.optional(v.string()),
    totalTokensUsed: v.optional(v.number()),
    totalCost: v.optional(v.number()),
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_video", ["videoId"])
    .index("by_deception_score", ["deceptionScore"])
    .index("by_substance_score", ["substanceScore"]),

  // ============================================
  // NUGGETS
  // ============================================
  nuggets: defineTable({
    videoId: v.id("videos"),
    analysisId: v.id("analyses"),
    channelId: v.optional(v.id("channels")),
    insight: v.string(),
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
    sourceQuote: v.optional(v.string()),
    timestamp: v.optional(v.string()),
    prerequisites: v.optional(v.string()),
    conditionsWhenTrue: v.optional(v.string()),
    failureModes: v.optional(v.string()),
    confidence: v.number(),
    isVerified: v.boolean(),
    embeddingId: v.optional(v.string()),
    // Vector embedding for semantic search (1536 dimensions for OpenAI text-embedding-3-small)
    embedding: v.optional(v.array(v.float64())),
    tags: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_video", ["videoId"])
    .index("by_analysis", ["analysisId"])
    .index("by_channel", ["channelId"])
    .index("by_category", ["category"])
    .index("by_confidence", ["confidence"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1536,
      filterFields: ["category", "channelId"],
    }),

  // ============================================
  // ANALYSIS JOBS
  // ============================================
  analysisJobs: defineTable({
    videoId: v.id("videos"),
    status: v.union(
      v.literal("queued"),
      v.literal("processing"),
      v.literal("completed"),
      v.literal("failed")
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
    agentThreadId: v.optional(v.string()),
    lastCheckpoint: v.optional(v.string()),
    attempts: v.number(),
    runGeneration: v.optional(v.number()),
    lastError: v.optional(v.string()),
    priority: v.number(),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  })
    .index("by_status", ["status", "priority"])
    .index("by_video", ["videoId"]),

  // ============================================
  // CHANNEL JOBS
  // ============================================
  channelJobs: defineTable({
    channelId: v.id("channels"),
    requestedBy: v.optional(v.id("users")),
    status: v.union(
      v.literal("queued"),
      v.literal("fetching_videos"),
      v.literal("processing"),
      v.literal("completed"),
      v.literal("failed")
    ),
    totalVideos: v.optional(v.number()),
    videosProcessed: v.number(),
    videosFailed: v.number(),
    maxVideos: v.number(),
    includeShorts: v.boolean(),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  })
    .index("by_channel", ["channelId"])
    .index("by_status", ["status"]),
});
