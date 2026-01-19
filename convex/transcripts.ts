"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";

/**
 * Transcript fetching result
 */
interface TranscriptResult {
  text: string;
  hasTimestamps: boolean;
  source: "youtube-transcript-plus" | "supadata" | "youtubei" | "description";
}

/**
 * Video metadata result
 */
interface VideoMetadata {
  title?: string;
  description?: string;
  thumbnailUrl?: string;
  duration?: number;
  channelName?: string;
  ytChannelId?: string;
}

/**
 * Fetch video metadata from noembed.com (simple, reliable, no auth)
 * This is a fallback for when youtubei.js fails
 */
async function fetchMetadataFromNoembed(videoId: string): Promise<VideoMetadata> {
  try {
    const url = `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`;
    const response = await fetch(url);

    if (!response.ok) {
      console.log(`[Metadata] noembed.com failed: ${response.status}`);
      return {};
    }

    const data = await response.json();

    if (data.error) {
      console.log(`[Metadata] noembed.com error: ${data.error}`);
      return {};
    }

    console.log(`[Metadata] noembed.com: Got title "${data.title}"`);

    return {
      title: data.title,
      channelName: data.author_name,
      thumbnailUrl: data.thumbnail_url,
    };
  } catch (error) {
    console.log(`[Metadata] noembed.com failed:`, error instanceof Error ? error.message : "Unknown error");
    return {};
  }
}

/**
 * Method 1: youtube-transcript-plus (primary)
 * Most reliable as of Jan 2026
 */
async function fetchWithYoutubeTranscriptPlus(videoId: string): Promise<TranscriptResult | null> {
  try {
    const { fetchTranscript } = await import("youtube-transcript-plus");
    const segments = await fetchTranscript(videoId);

    if (!segments || segments.length === 0) {
      return null;
    }

    // Format with timestamps
    const text = segments
      .map((segment: { text: string; offset: number; duration: number }) => {
        const startMs = segment.offset;
        const minutes = Math.floor(startMs / 60000);
        const seconds = Math.floor((startMs % 60000) / 1000);
        const timestamp = `${minutes}:${seconds.toString().padStart(2, "0")}`;
        return `[${timestamp}] ${segment.text}`;
      })
      .join("\n");

    console.log(`[Transcript] youtube-transcript-plus: Got ${segments.length} segments`);
    return { text, hasTimestamps: true, source: "youtube-transcript-plus" };
  } catch (error) {
    console.log(`[Transcript] youtube-transcript-plus failed:`, error instanceof Error ? error.message : "Unknown error");
    return null;
  }
}

/**
 * Method 2: Supadata API (fallback)
 * Paid API with free tier (100 requests/month)
 * More reliable as it uses residential IPs
 */
async function fetchWithSupadata(videoId: string): Promise<TranscriptResult | null> {
  const apiKey = process.env.SUPADATA_API_KEY;
  if (!apiKey) {
    console.log(`[Transcript] Supadata: No API key configured`);
    return null;
  }

  try {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const response = await fetch(
      `https://api.supadata.ai/v1/transcript?url=${encodeURIComponent(url)}&mode=native`,
      {
        headers: {
          "x-api-key": apiKey,
        },
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Supadata API error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();

    // Handle async job response
    if (data.jobId) {
      console.log(`[Transcript] Supadata: Job queued, ID: ${data.jobId}`);
      // For now, we don't wait for async jobs - fall through to next method
      return null;
    }

    // Extract transcript text
    if (data.content && data.content.length > 0) {
      const text = data.content
        .map((segment: { text: string; start?: number }) => {
          if (segment.start !== undefined) {
            const startMs = segment.start * 1000;
            const minutes = Math.floor(startMs / 60000);
            const seconds = Math.floor((startMs % 60000) / 1000);
            const timestamp = `${minutes}:${seconds.toString().padStart(2, "0")}`;
            return `[${timestamp}] ${segment.text}`;
          }
          return segment.text;
        })
        .join("\n");

      console.log(`[Transcript] Supadata: Got ${data.content.length} segments`);
      return { text, hasTimestamps: true, source: "supadata" };
    }

    return null;
  } catch (error) {
    console.log(`[Transcript] Supadata failed:`, error instanceof Error ? error.message : "Unknown error");
    return null;
  }
}

/**
 * Method 3: youtubei.js (legacy fallback)
 * May still work for some videos
 */
async function fetchWithYoutubei(videoId: string): Promise<{ transcript: TranscriptResult | null; metadata: VideoMetadata }> {
  try {
    const { Innertube } = await import("youtubei.js");
    const youtube = await Innertube.create();
    const info = await youtube.getInfo(videoId);

    // Extract metadata even if transcript fails
    const metadata: VideoMetadata = {
      title: info.basic_info.title,
      description: info.basic_info.short_description,
      thumbnailUrl: info.basic_info.thumbnail?.[0]?.url,
      duration: info.basic_info.duration,
      channelName: info.basic_info.author,
      ytChannelId: info.basic_info.channel_id,
    };

    // Try to get transcript
    try {
      const transcriptInfo = await info.getTranscript();
      if (transcriptInfo?.transcript?.content?.body?.initial_segments) {
        const segments = transcriptInfo.transcript.content.body.initial_segments;

        const text = segments
          .map((segment: { snippet?: { text?: string }; start_ms?: string }) => {
            const segmentText = segment.snippet?.text || "";
            const startMs = parseInt(segment.start_ms || "0", 10);
            const minutes = Math.floor(startMs / 60000);
            const seconds = Math.floor((startMs % 60000) / 1000);
            const timestamp = `${minutes}:${seconds.toString().padStart(2, "0")}`;
            return `[${timestamp}] ${segmentText}`;
          })
          .join("\n");

        console.log(`[Transcript] youtubei.js: Got ${segments.length} segments`);
        return {
          transcript: { text, hasTimestamps: true, source: "youtubei" },
          metadata,
        };
      }
    } catch (transcriptError) {
      console.log(`[Transcript] youtubei.js transcript failed:`, transcriptError instanceof Error ? transcriptError.message : "Unknown");
    }

    // Use description as last resort
    if (metadata.description && metadata.description.length >= 50) {
      console.log(`[Transcript] Using description as fallback (${metadata.description.length} chars)`);
      return {
        transcript: { text: metadata.description, hasTimestamps: false, source: "description" },
        metadata,
      };
    }

    return { transcript: null, metadata };
  } catch (error) {
    console.log(`[Transcript] youtubei.js failed:`, error instanceof Error ? error.message : "Unknown error");
    return { transcript: null, metadata: {} };
  }
}

/**
 * Fetches YouTube video transcript using layered fallback approach
 * Priority: youtube-transcript-plus -> ai-youtube-transcript -> youtubei.js -> description
 */
export const fetchTranscript = action({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (ctx, args) => {
    const video = await ctx.runQuery(internal.videos.getVideoInternal, {
      videoId: args.videoId,
    });

    if (!video) {
      throw new Error("Video not found");
    }

    // Update status
    await ctx.runMutation(internal.videos.updateVideoStatus, {
      videoId: args.videoId,
      status: "fetching_transcript",
    });

    try {
      const ytVideoId = video.ytVideoId;
      let transcriptResult: TranscriptResult | null = null;
      let metadata: VideoMetadata = {};

      // Method 1: youtube-transcript-plus (primary)
      console.log(`[Transcript] Trying youtube-transcript-plus for ${ytVideoId}...`);
      transcriptResult = await fetchWithYoutubeTranscriptPlus(ytVideoId);

      // Method 2: Supadata API (fallback - uses residential IPs)
      if (!transcriptResult) {
        console.log(`[Transcript] Trying Supadata API for ${ytVideoId}...`);
        transcriptResult = await fetchWithSupadata(ytVideoId);
      }

      // Method 3: youtubei.js (gets metadata + transcript/description)
      if (!transcriptResult) {
        console.log(`[Transcript] Trying youtubei.js for ${ytVideoId}...`);
        const youtubeResult = await fetchWithYoutubei(ytVideoId);
        transcriptResult = youtubeResult.transcript;
        metadata = youtubeResult.metadata;
      } else {
        // If we got transcript from other methods, still fetch metadata from youtubei
        console.log(`[Transcript] Fetching metadata from youtubei.js...`);
        const youtubeResult = await fetchWithYoutubei(ytVideoId);
        metadata = youtubeResult.metadata;
      }

      // Fallback: If we still don't have a title, try noembed.com
      if (!metadata.title) {
        console.log(`[Transcript] Trying noembed.com for metadata fallback...`);
        const noembedMetadata = await fetchMetadataFromNoembed(ytVideoId);
        metadata = {
          ...metadata,
          title: noembedMetadata.title || metadata.title,
          channelName: noembedMetadata.channelName || metadata.channelName,
          thumbnailUrl: noembedMetadata.thumbnailUrl || metadata.thumbnailUrl,
        };
      }

      // Validate transcript
      if (!transcriptResult || !transcriptResult.text || transcriptResult.text.trim().length < 50) {
        throw new Error(
          "No transcript available for this video. " +
            "The video may not have captions enabled, or all transcript sources failed."
        );
      }

      console.log(`[Transcript] Success via ${transcriptResult.source}: ${transcriptResult.text.length} chars`);

      // Create or get channel record if channel info is available
      let channelId = undefined;
      if (metadata.ytChannelId && metadata.channelName) {
        channelId = await ctx.runMutation(internal.channels.getOrCreateChannelInternal, {
          ytChannelId: metadata.ytChannelId,
          name: metadata.channelName,
        });
      }

      // Update video with metadata and transcript
      await ctx.runMutation(internal.videos.updateVideoMetadata, {
        videoId: args.videoId,
        title: metadata.title || video.title || "Unknown Title",
        description: metadata.description,
        thumbnailUrl: metadata.thumbnailUrl,
        duration: metadata.duration,
        channelName: metadata.channelName,
        ytChannelId: metadata.ytChannelId,
        channelId,
        transcriptText: transcriptResult.text.length < 100000 ? transcriptResult.text : undefined,
        hasTimestamps: transcriptResult.hasTimestamps,
      });

      // If transcript is too long, store in Convex storage
      if (transcriptResult.text.length >= 100000) {
        const blob = new Blob([transcriptResult.text], { type: "text/plain" });
        await ctx.storage.store(blob);
      }

      return {
        success: true,
        title: metadata.title,
        transcriptLength: transcriptResult.text.length,
        hasTimestamps: transcriptResult.hasTimestamps,
        source: transcriptResult.source,
      };
    } catch (error) {
      console.error("[Transcript] All methods failed:", error);

      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId: args.videoId,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "Failed to fetch transcript",
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  },
});

/**
 * Refetch metadata for a video (useful for fixing "Loading..." titles)
 */
export const refetchMetadata = action({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (ctx, args): Promise<{ skipped?: boolean; updated?: boolean; title: string }> => {
    const video = await ctx.runQuery(internal.videos.getVideoInternal, {
      videoId: args.videoId,
    });

    if (!video) {
      throw new Error("Video not found");
    }

    // If title is already good, skip
    if (video.title && video.title !== "Loading..." && video.title !== "Unknown Title") {
      return { skipped: true, title: video.title };
    }

    // Try to fetch from noembed.com
    let metadata = await fetchMetadataFromNoembed(video.ytVideoId);

    if (!metadata.title) {
      // Try youtubei.js as fallback
      const youtubeResult = await fetchWithYoutubei(video.ytVideoId);
      if (youtubeResult.metadata.title) {
        metadata = {
          ...metadata,
          title: youtubeResult.metadata.title,
          channelName: youtubeResult.metadata.channelName,
          thumbnailUrl: youtubeResult.metadata.thumbnailUrl,
        };
      }
    }

    if (!metadata.title) {
      throw new Error("Could not fetch metadata from any source");
    }

    // Update video with new metadata
    await ctx.runMutation(internal.videos.updateVideoMetadata, {
      videoId: args.videoId,
      title: metadata.title,
      channelName: metadata.channelName,
      thumbnailUrl: metadata.thumbnailUrl,
      hasTimestamps: video.hasTimestamps,
    });

    return { updated: true, title: metadata.title };
  },
});
