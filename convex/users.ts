// User management with tier system and rate limiting
// Implements the user tier system for rate limiting and feature access

import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import type { Id, Doc } from "./_generated/dataModel";

// ============================================
// TIER CONFIGURATION
// ============================================

export const TIER_LIMITS = {
  free: {
    videosPerMonth: 5,
    channelJobsPerMonth: 0,
    priority: 0, // Lowest priority in queue
  },
  pro: {
    videosPerMonth: 50,
    channelJobsPerMonth: 3,
    priority: 1,
  },
  power: {
    videosPerMonth: 200,
    channelJobsPerMonth: 10,
    priority: 2,
  },
  team: {
    videosPerMonth: Infinity,
    channelJobsPerMonth: Infinity,
    priority: 3, // Highest priority
  },
} as const;

export type Tier = keyof typeof TIER_LIMITS;

// ============================================
// QUERIES
// ============================================

export const getUser = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.userId);
  },
});

export const getUserByToken = query({
  args: { tokenIdentifier: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tokenIdentifier))
      .first();
  },
});

export const getUserByEmail = query({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();
  },
});

export const getCurrentUserLimits = query({
  args: { userId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    if (!args.userId) {
      // Anonymous user - treat as free tier
      return {
        tier: "free" as Tier,
        limits: TIER_LIMITS.free,
        usage: { videosThisMonth: 0, channelJobsThisMonth: 0 },
        remaining: {
          videos: TIER_LIMITS.free.videosPerMonth,
          channelJobs: TIER_LIMITS.free.channelJobsPerMonth,
        },
      };
    }

    const user = await ctx.db.get(args.userId);
    if (!user) {
      return {
        tier: "free" as Tier,
        limits: TIER_LIMITS.free,
        usage: { videosThisMonth: 0, channelJobsThisMonth: 0 },
        remaining: {
          videos: TIER_LIMITS.free.videosPerMonth,
          channelJobs: TIER_LIMITS.free.channelJobsPerMonth,
        },
      };
    }

    const limits = TIER_LIMITS[user.tier];
    const remaining = {
      videos: Math.max(0, limits.videosPerMonth - user.videosAnalyzedThisMonth),
      channelJobs: Math.max(0, limits.channelJobsPerMonth),
    };

    return {
      tier: user.tier,
      limits,
      usage: {
        videosThisMonth: user.videosAnalyzedThisMonth,
        channelJobsThisMonth: 0, // TODO: track this separately
      },
      remaining,
    };
  },
});

// Internal queries
export const getUserInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.userId);
  },
});

export const getUserByTokenInternal = internalQuery({
  args: { tokenIdentifier: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tokenIdentifier))
      .first();
  },
});

// ============================================
// MUTATIONS
// ============================================

/**
 * Get or create a user based on their auth token
 * Used when a user first authenticates
 */
export const getOrCreateUser = mutation({
  args: {
    tokenIdentifier: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Check if user already exists
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tokenIdentifier))
      .first();

    if (existing) {
      // Update last active time
      await ctx.db.patch(existing._id, {
        lastActiveAt: Date.now(),
        ...(args.email && { email: args.email }),
        ...(args.name && { name: args.name }),
        ...(args.imageUrl && { imageUrl: args.imageUrl }),
      });
      return existing._id;
    }

    // Create new user
    return await ctx.db.insert("users", {
      tokenIdentifier: args.tokenIdentifier,
      email: args.email,
      name: args.name,
      imageUrl: args.imageUrl,
      tier: "free",
      videosAnalyzedThisMonth: 0,
      videosAnalyzedLifetime: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    });
  },
});

/**
 * Check if a user can perform an action based on their tier
 * Returns { allowed: boolean, reason?: string }
 */
export const checkUserLimit = mutation({
  args: {
    userId: v.optional(v.id("users")),
    action: v.union(v.literal("analyze_video"), v.literal("channel_job")),
  },
  handler: async (ctx, args): Promise<{ allowed: boolean; reason?: string }> => {
    // If no user ID provided, use free tier limits
    let user: Doc<"users"> | null = null;
    let tier: Tier = "free";

    if (args.userId) {
      user = await ctx.db.get(args.userId);
      if (user) {
        tier = user.tier;
      }
    }

    const limits = TIER_LIMITS[tier];

    if (args.action === "analyze_video") {
      const videosThisMonth = user?.videosAnalyzedThisMonth ?? 0;
      if (videosThisMonth >= limits.videosPerMonth) {
        return {
          allowed: false,
          reason: `You've reached your monthly limit of ${limits.videosPerMonth} videos. Upgrade to analyze more.`,
        };
      }
      return { allowed: true };
    }

    if (args.action === "channel_job") {
      if (limits.channelJobsPerMonth === 0) {
        return {
          allowed: false,
          reason: "Channel bulk analysis is not available on the free tier. Upgrade to Pro or higher.",
        };
      }
      // TODO: Track channel jobs per month
      return { allowed: true };
    }

    return { allowed: true };
  },
});

// Internal mutations
export const incrementUserVideoCount = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return;

    await ctx.db.patch(args.userId, {
      videosAnalyzedThisMonth: user.videosAnalyzedThisMonth + 1,
      videosAnalyzedLifetime: user.videosAnalyzedLifetime + 1,
      lastActiveAt: Date.now(),
    });
  },
});

export const resetMonthlyUsage = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Get all users
    const users = await ctx.db.query("users").collect();

    // Reset monthly counts
    for (const user of users) {
      await ctx.db.patch(user._id, {
        videosAnalyzedThisMonth: 0,
      });
    }

    console.log(`[Users] Reset monthly usage for ${users.length} users`);
  },
});

export const updateUserTier = internalMutation({
  args: {
    userId: v.id("users"),
    tier: v.union(
      v.literal("free"),
      v.literal("pro"),
      v.literal("power"),
      v.literal("team")
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, {
      tier: args.tier,
    });
  },
});

// ============================================
// TIER HELPERS (for use in other modules)
// ============================================

/**
 * Get the queue priority for a user's tier
 */
export function getTierPriority(tier: Tier): number {
  return TIER_LIMITS[tier].priority;
}

/**
 * Check if a tier has access to a feature
 */
export function tierHasFeature(tier: Tier, feature: "channel_jobs" | "priority_queue"): boolean {
  switch (feature) {
    case "channel_jobs":
      return TIER_LIMITS[tier].channelJobsPerMonth > 0;
    case "priority_queue":
      return TIER_LIMITS[tier].priority > 0;
    default:
      return false;
  }
}
