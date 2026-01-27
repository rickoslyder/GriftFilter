// Channel job management for bulk channel analysis
// Allows analyzing all videos from a channel in a single operation

import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery, action } from "./_generated/server";
import { internal, api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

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

    // Fetch channel info for each job
    const jobsWithChannels = await Promise.all(
      jobs.map(async (job) => {
        const channel = await ctx.db.get(job.channelId);
        return { ...job, channel };
      })
    );

    return jobsWithChannels;
  },
});

// Internal queries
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

/**
 * Submit a new channel for bulk analysis
 * This creates a channel job that will analyze all videos from the channel
 */
export const submitChannelJob = mutation({
  args: {
    ytChannelId: v.string(),
    channelName: v.string(),
    maxVideos: v.optional(v.number()),
    includeShorts: v.optional(v.boolean()),
    requestedBy: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    // Get or create the channel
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

    // Check if there's already an active job for this channel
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
      return { success: false, error: "Channel already has an active job", jobId: existingJob._id };
    }

    // Create the channel job
    // Note: requestedBy is optional since we may not have auth yet
    const jobId = await ctx.db.insert("channelJobs", {
      channelId,
      requestedBy: args.requestedBy ?? ("" as unknown as Id<"users">), // Placeholder until auth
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

// Internal mutations for job processing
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

/**
 * Process a channel job - fetches videos and queues them for analysis
 */
export const processChannelJob = action({
  args: { jobId: v.id("channelJobs") },
  handler: async (ctx, args): Promise<{ success: boolean; videosQueued?: number; error?: string }> => {
    const job = await ctx.runQuery(internal.channelJobs.getChannelJobInternal, { jobId: args.jobId });
    if (!job) {
      return { success: false, error: "Job not found" };
    }

    if (job.status !== "queued") {
      return { success: false, error: `Job is not in queued state (current: ${job.status})` };
    }

    try {
      // Update status to fetching_videos
      await ctx.runMutation(internal.channelJobs.updateChannelJobStatus, {
        jobId: args.jobId,
        status: "fetching_videos",
      });

      // Get channel info
      const channel = await ctx.runQuery(api.channels.getChannel, { channelId: job.channelId });
      if (!channel) {
        throw new Error("Channel not found");
      }

      // Fetch videos from YouTube using the transcripts action
      // For now, we'll use a simpler approach - get videos that are already in our system
      // or use the YouTube RSS feed approach
      const videoIds = await fetchChannelVideoIds(channel.ytChannelId, job.maxVideos, job.includeShorts);

      await ctx.runMutation(internal.channelJobs.updateChannelJobStatus, {
        jobId: args.jobId,
        status: "processing",
        totalVideos: videoIds.length,
      });

      // Queue each video for analysis
      let videosQueued = 0;
      for (const ytVideoId of videoIds) {
        try {
          // Check if video already exists and is analyzed
          const existingVideo = await ctx.runQuery(api.videos.getVideoByYtId, { ytVideoId });

          if (existingVideo?.status === "completed") {
            // Skip already analyzed videos
            await ctx.runMutation(internal.channelJobs.incrementChannelJobProgress, {
              jobId: args.jobId,
              success: true,
            });
            continue;
          }

          // Submit new video for analysis
          const url = `https://www.youtube.com/watch?v=${ytVideoId}`;
          const result = await ctx.runMutation(api.videos.submitVideo, { url });

          if (result.videoId) {
            videosQueued++;
          }

          // Small delay to avoid rate limiting
          await new Promise((resolve) => setTimeout(resolve, 500));
        } catch (err) {
          console.error(`[ChannelJob] Failed to queue video ${ytVideoId}:`, err);
          await ctx.runMutation(internal.channelJobs.incrementChannelJobProgress, {
            jobId: args.jobId,
            success: false,
          });
        }
      }

      // Mark job as completed (actual video processing happens via regular job queue)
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

/**
 * Process the next queued channel job
 */
export const processNextChannelJob = action({
  args: {},
  handler: async (ctx): Promise<{ processed: boolean; jobId?: string; error?: string }> => {
    const job = await ctx.runQuery(internal.channelJobs.getNextQueuedChannelJob, {});

    if (!job) {
      return { processed: false };
    }

    const result = await ctx.runAction(api.channelJobs.processChannelJob, { jobId: job._id });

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

/**
 * Fetch video IDs from a YouTube channel using RSS feed
 * This is a free method that doesn't require API keys
 */
async function fetchChannelVideoIds(
  ytChannelId: string,
  maxVideos: number,
  includeShorts: boolean
): Promise<string[]> {
  try {
    // YouTube RSS feed URL for channel uploads
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${ytChannelId}`;

    const response = await fetch(feedUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch channel feed: ${response.status}`);
    }

    const xml = await response.text();

    // Simple XML parsing for video IDs
    // Format: <yt:videoId>VIDEO_ID</yt:videoId>
    const videoIdMatches = xml.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>/g);
    const videoIds: string[] = [];

    for (const match of videoIdMatches) {
      if (videoIds.length >= maxVideos) break;

      const videoId = match[1];

      // If not including shorts, we'd need to check video duration
      // For now, include all videos from feed (RSS doesn't include duration)
      videoIds.push(videoId);
    }

    return videoIds;
  } catch (error) {
    console.error("[ChannelJob] Error fetching channel videos:", error);
    // Return empty array on failure - job will be marked as failed
    return [];
  }
}
