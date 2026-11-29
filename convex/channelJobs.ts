// Channel job management for bulk channel analysis
// Uses atomic claimChannelJob mutation and explicit error propagation on RSS fetch failure.

import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery, action } from "./_generated/server";
import { internal, api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { decideChannelJobClaim } from "./domain/analysisLifecycle";

const CHANNEL_FEED_TIMEOUT_MS = 15_000;

// ============================================
// QUERIES
// ============================================

export const getChannelJob = query({
  args: { jobId: v.id("channelJobs") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.jobId);
  },
});

export const getChannelJobByChannel = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("channelJobs")
      .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
      .order("desc")
      .first();
  },
});

export const listActiveChannelJobs = query({
  args: {},
  handler: async (ctx) => {
    const jobs = await ctx.db
      .query("channelJobs")
      .withIndex("by_status")
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "queued"),
          q.eq(q.field("status"), "fetching_videos"),
          q.eq(q.field("status"), "processing")
        )
      )
      .collect();

    return await Promise.all(
      jobs.map(async (job) => {
        const channel = await ctx.db.get(job.channelId);
        return { ...job, channel };
      })
    );
  },
});

export const getNextQueuedChannelJob = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("channelJobs")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .first();
  },
});

export const getChannelJobInternal = internalQuery({
  args: { jobId: v.id("channelJobs") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.jobId);
  },
});

// ============================================
// MUTATIONS
// ============================================

export const submitChannelJob = mutation({
  args: {
    ytChannelId: v.string(),
    channelName: v.string(),
    maxVideos: v.optional(v.number()),
    includeShorts: v.optional(v.boolean()),
    requestedBy: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const existingChannel = await ctx.db
      .query("channels")
      .withIndex("by_yt_channel_id", (q) => q.eq("ytChannelId", args.ytChannelId))
      .first();

    let channelId: Id<"channels">;
    if (existingChannel) {
      channelId = existingChannel._id;
    } else {
      channelId = await ctx.db.insert("channels", {
        ytChannelId: args.ytChannelId,
        name: args.channelName,
        totalVideosAnalyzed: 0,
        createdAt: Date.now(),
      });
    }

    const existingJob = await ctx.db
      .query("channelJobs")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "queued"),
          q.eq(q.field("status"), "fetching_videos"),
          q.eq(q.field("status"), "processing")
        )
      )
      .first();

    if (existingJob) {
      return {
        success: false,
        error: "Channel already has an active job",
        jobId: existingJob._id,
      };
    }

    const jobId = await ctx.db.insert("channelJobs", {
      channelId,
      requestedBy: args.requestedBy,
      status: "queued",
      videosProcessed: 0,
      videosFailed: 0,
      maxVideos: args.maxVideos ?? 10,
      includeShorts: args.includeShorts ?? false,
      createdAt: Date.now(),
    });

    return { success: true, jobId, channelId };
  },
});

/**
 * Atomically claim a queued channel job (eliminates TOCTOU double-claim across crons).
 */
export const claimChannelJob = internalMutation({
  args: { jobId: v.id("channelJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return { claimed: false as const, error: "Job not found" };
    }

    const decision = decideChannelJobClaim(job.status);
    if (!decision.allowed) {
      return { claimed: false as const, error: decision.reason };
    }

    await ctx.db.patch(args.jobId, {
      status: decision.nextStatus,
      startedAt: Date.now(),
    });

    return {
      claimed: true as const,
      job: {
        _id: job._id,
        channelId: job.channelId,
        maxVideos: job.maxVideos,
        includeShorts: job.includeShorts,
      },
    };
  },
});

export const updateChannelJobStatus = internalMutation({
  args: {
    jobId: v.id("channelJobs"),
    status: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("fetching_videos"),
        v.literal("processing"),
        v.literal("completed"),
        v.literal("failed")
      )
    ),
    totalVideos: v.optional(v.number()),
    videosProcessed: v.optional(v.number()),
    videosFailed: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { jobId, ...updates } = args;
    const patchData: Record<string, unknown> = {};

    if (updates.status !== undefined) {
      patchData.status = updates.status;
      if (updates.status === "fetching_videos" || updates.status === "processing") {
        const job = await ctx.db.get(jobId);
        if (job && !job.startedAt) {
          patchData.startedAt = Date.now();
        }
      }
      if (updates.status === "completed" || updates.status === "failed") {
        patchData.completedAt = Date.now();
      }
    }

    if (updates.totalVideos !== undefined) {
      patchData.totalVideos = updates.totalVideos;
    }

    if (updates.videosProcessed !== undefined) {
      patchData.videosProcessed = updates.videosProcessed;
    }

    if (updates.videosFailed !== undefined) {
      patchData.videosFailed = updates.videosFailed;
    }

    await ctx.db.patch(jobId, patchData);
  },
});

export const incrementChannelJobProgress = internalMutation({
  args: {
    jobId: v.id("channelJobs"),
    success: v.boolean(),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return;

    if (args.success) {
      await ctx.db.patch(args.jobId, {
        videosProcessed: job.videosProcessed + 1,
      });
    } else {
      await ctx.db.patch(args.jobId, {
        videosFailed: job.videosFailed + 1,
      });
    }
  },
});

// ============================================
// ACTIONS
// ============================================

export const processChannelJob = action({
  args: { jobId: v.id("channelJobs") },
  handler: async (
    ctx,
    args
  ): Promise<{ success: boolean; videosQueued?: number; error?: string }> => {
    const claim = await ctx.runMutation(internal.channelJobs.claimChannelJob, {
      jobId: args.jobId,
    });

    if (!claim.claimed) {
      return { success: false, error: claim.error };
    }

    const { job } = claim;

    try {
      const channel = await ctx.runQuery(api.channels.getChannel, {
        channelId: job.channelId,
      });
      if (!channel) {
        throw new Error("Channel not found");
      }

      const videoIds = await fetchChannelVideoIds(
        channel.ytChannelId,
        job.maxVideos,
        job.includeShorts
      );

      await ctx.runMutation(internal.channelJobs.updateChannelJobStatus, {
        jobId: args.jobId,
        status: "processing",
        totalVideos: videoIds.length,
      });

      let videosQueued = 0;
      for (const ytVideoId of videoIds) {
        try {
          const existingVideo = await ctx.runQuery(api.videos.getVideoByYtId, {
            ytVideoId,
          });

          if (existingVideo?.status === "completed") {
            await ctx.runMutation(internal.channelJobs.incrementChannelJobProgress, {
              jobId: args.jobId,
              success: true,
            });
            continue;
          }

          const url = `https://www.youtube.com/watch?v=${ytVideoId}`;
          const result = await ctx.runMutation(api.videos.submitVideo, { url });

          if (result.videoId) {
            videosQueued++;
          }

          await new Promise((resolve) => setTimeout(resolve, 500));
        } catch (err) {
          console.error(`[ChannelJob] Failed to queue video ${ytVideoId}:`, err);
          await ctx.runMutation(internal.channelJobs.incrementChannelJobProgress, {
            jobId: args.jobId,
            success: false,
          });
        }
      }

      await ctx.runMutation(internal.channelJobs.updateChannelJobStatus, {
        jobId: args.jobId,
        status: "completed",
      });

      return { success: true, videosQueued };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[ChannelJob] Failed to process channel job:`, errorMessage);

      await ctx.runMutation(internal.channelJobs.updateChannelJobStatus, {
        jobId: args.jobId,
        status: "failed",
      });

      return { success: false, error: errorMessage };
    }
  },
});

export const processNextChannelJob = action({
  args: {},
  handler: async (
    ctx
  ): Promise<{ processed: boolean; jobId?: string; error?: string }> => {
    const job = await ctx.runQuery(internal.channelJobs.getNextQueuedChannelJob, {});

    if (!job) {
      return { processed: false };
    }

    const result = await ctx.runAction(api.channelJobs.processChannelJob, {
      jobId: job._id,
    });

    return {
      processed: result.success,
      jobId: job._id,
      error: result.error,
    };
  },
});

// ============================================
// HELPERS
// ============================================

async function fetchChannelVideoIds(
  ytChannelId: string,
  maxVideos: number,
  _includeShorts: boolean
): Promise<string[]> {
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ytChannelId)}`;

  const response = await fetch(feedUrl, {
    signal: AbortSignal.timeout(CHANNEL_FEED_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch channel feed: ${response.status}`);
  }

  const xml = await response.text();
  const videoIdMatches = xml.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>/g);
  const videoIds: string[] = [];

  for (const match of videoIdMatches) {
    if (videoIds.length >= maxVideos) break;
    videoIds.push(match[1]);
  }

  return videoIds;
}
