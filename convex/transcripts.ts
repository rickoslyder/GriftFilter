"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  MIN_TRANSCRIPT_LENGTH,
  INLINE_TRANSCRIPT_MAX_CHARS,
} from "./domain/constants";

const EXTERNAL_FETCH_TIMEOUT_MS = 15_000;

interface TranscriptResult {
  text: string;
  hasTimestamps: boolean;
  source: "youtube-transcript-plus" | "supadata" | "youtubei" | "description";
}

interface VideoMetadata {
  title?: string;
  description?: string;
  thumbnailUrl?: string;
  duration?: number;
  channelName?: string;
  ytChannelId?: string;
}

function formatTimestampMs(startMs: number): string {
  const safeMs = Number.isFinite(startMs) && startMs >= 0 ? startMs : 0;
  const minutes = Math.floor(safeMs / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

async function fetchMetadataFromNoembed(videoId: string): Promise<VideoMetadata> {
  try {
    const url = `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.log(`[Metadata] noembed.com failed: ${response.status}`);
      return {};
    }

    const data = (await response.json()) as {
      error?: string;
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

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
    console.log(
      `[Metadata] noembed.com failed:`,
      error instanceof Error ? error.message : "Unknown error"
    );
    return {};
  }
}

async function fetchWithYoutubeTranscriptPlus(videoId: string): Promise<TranscriptResult | null> {
  try {
    const { fetchTranscript } = await import("youtube-transcript-plus");
    const segments = await fetchTranscript(videoId);

    if (!segments || segments.length === 0) {
      return null;
    }

    const text = segments
      .map((segment: { text: string; offset: number; duration: number }) => {
        return `[${formatTimestampMs(segment.offset)}] ${segment.text}`;
      })
      .join("\n");

    console.log(`[Transcript] youtube-transcript-plus: Got ${segments.length} segments`);
    return { text, hasTimestamps: true, source: "youtube-transcript-plus" };
  } catch (error) {
    console.log(
      `[Transcript] youtube-transcript-plus failed:`,
      error instanceof Error ? error.message : "Unknown error"
    );
    return null;
  }
}

async function fetchWithSupadata(videoId: string): Promise<TranscriptResult | null> {
  const apiKey = process.env.SUPADATA_API_KEY;
  if (!apiKey) {
    console.log(`[Transcript] Supadata: No API key configured`);
    return null;
  }

  try {
    const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const response = await fetch(
      `https://api.supadata.ai/v1/transcript?url=${encodeURIComponent(url)}&mode=auto`,
      {
        headers: { "x-api-key": apiKey },
        signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Supadata API error: ${response.status} - ${errorText}`);
    }

    const data = (await response.json()) as {
      jobId?: string;
      content?: Array<{ text: string; start?: number }>;
    };

    if (data.jobId) {
      console.log(`[Transcript] Supadata: Job queued, ID: ${data.jobId}`);
      return null;
    }

    if (data.content && data.content.length > 0) {
      const text = data.content
        .map((segment) => {
          if (segment.start !== undefined) {
            return `[${formatTimestampMs(segment.start * 1000)}] ${segment.text}`;
          }
          return segment.text;
        })
        .join("\n");

      console.log(`[Transcript] Supadata: Got ${data.content.length} segments`);
      return { text, hasTimestamps: true, source: "supadata" };
    }

    return null;
  } catch (error) {
    console.log(
      `[Transcript] Supadata failed:`,
      error instanceof Error ? error.message : "Unknown error"
    );
    return null;
  }
}

async function fetchWithYoutubei(
  videoId: string
): Promise<{ transcript: TranscriptResult | null; metadata: VideoMetadata }> {
  try {
    const { Innertube } = await import("youtubei.js");
    const youtube = await Innertube.create();
    const info = await youtube.getInfo(videoId);

    const metadata: VideoMetadata = {
      title: info.basic_info.title,
      description: info.basic_info.short_description,
      thumbnailUrl: info.basic_info.thumbnail?.[0]?.url,
      duration: info.basic_info.duration,
      channelName: info.basic_info.author,
      ytChannelId: info.basic_info.channel_id,
    };

    try {
      const transcriptInfo = await info.getTranscript();
      if (transcriptInfo?.transcript?.content?.body?.initial_segments) {
        const segments = transcriptInfo.transcript.content.body.initial_segments;

        const text = segments
          .map((segment: { snippet?: { text?: string }; start_ms?: string }) => {
            const segmentText = segment.snippet?.text || "";
            const startMs = parseInt(segment.start_ms || "0", 10);
            return `[${formatTimestampMs(startMs)}] ${segmentText}`;
          })
          .join("\n");

        console.log(`[Transcript] youtubei.js: Got ${segments.length} segments`);
        return {
          transcript: { text, hasTimestamps: true, source: "youtubei" },
          metadata,
        };
      }
    } catch (transcriptError) {
      console.log(
        `[Transcript] youtubei.js transcript failed:`,
        transcriptError instanceof Error ? transcriptError.message : "Unknown"
      );
    }

    if (metadata.description && metadata.description.length >= MIN_TRANSCRIPT_LENGTH) {
      console.log(
        `[Transcript] Using description as fallback (${metadata.description.length} chars)`
      );
      return {
        transcript: { text: metadata.description, hasTimestamps: false, source: "description" },
        metadata,
      };
    }

    return { transcript: null, metadata };
  } catch (error) {
    console.log(
      `[Transcript] youtubei.js failed:`,
      error instanceof Error ? error.message : "Unknown error"
    );
    return { transcript: null, metadata: {} };
  }
}

/**
 * Fetches YouTube video transcript using layered fallback approach:
 * youtube-transcript-plus -> Supadata -> youtubei.js -> description.
 * Persists transcriptStorageId when transcript exceeds inline limit.
 */
export const fetchTranscript = action({
  args: {
    videoId: v.id("videos"),
    managedByJob: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const video = await ctx.runQuery(internal.videos.getVideoInternal, {
      videoId: args.videoId,
    });

    if (!video) {
      throw new Error("Video not found");
    }

    if (!args.managedByJob) {
      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId: args.videoId,
        status: "fetching_transcript",
      });
    }

    try {
      const ytVideoId = video.ytVideoId;
      let transcriptResult: TranscriptResult | null = null;
      let metadata: VideoMetadata = {};

      console.log(`[Transcript] Trying youtube-transcript-plus for ${ytVideoId}...`);
      transcriptResult = await fetchWithYoutubeTranscriptPlus(ytVideoId);

      if (!transcriptResult) {
        console.log(`[Transcript] Trying Supadata API for ${ytVideoId}...`);
        transcriptResult = await fetchWithSupadata(ytVideoId);
      }

      if (!transcriptResult) {
        console.log(`[Transcript] Trying youtubei.js for ${ytVideoId}...`);
        const youtubeResult = await fetchWithYoutubei(ytVideoId);
        transcriptResult = youtubeResult.transcript;
        metadata = youtubeResult.metadata;
      } else {
        console.log(`[Transcript] Fetching metadata from youtubei.js...`);
        const youtubeResult = await fetchWithYoutubei(ytVideoId);
        metadata = youtubeResult.metadata;
      }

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

      if (
        !transcriptResult ||
        !transcriptResult.text ||
        transcriptResult.text.trim().length < MIN_TRANSCRIPT_LENGTH
      ) {
        throw new Error(
          "No transcript available for this video. " +
            "The video may not have captions enabled, or all transcript sources failed."
        );
      }

      console.log(
        `[Transcript] Success via ${transcriptResult.source}: ${transcriptResult.text.length} chars`
      );

      let channelId = undefined;
      if (metadata.ytChannelId && metadata.channelName) {
        channelId = await ctx.runMutation(internal.channels.getOrCreateChannelInternal, {
          ytChannelId: metadata.ytChannelId,
          name: metadata.channelName,
        });
      }

      // Store large transcripts in Convex file storage and persist the storageId
      let transcriptText: string | undefined = transcriptResult.text;
      let transcriptStorageId = undefined;
      if (transcriptResult.text.length >= INLINE_TRANSCRIPT_MAX_CHARS) {
        const blob = new Blob([transcriptResult.text], { type: "text/plain" });
        transcriptStorageId = await ctx.storage.store(blob);
        transcriptText = undefined;
      }

      await ctx.runMutation(internal.videos.updateVideoMetadata, {
        videoId: args.videoId,
        title: metadata.title || video.title || "Unknown Title",
        description: metadata.description,
        thumbnailUrl: metadata.thumbnailUrl,
        duration: metadata.duration,
        channelName: metadata.channelName,
        ytChannelId: metadata.ytChannelId,
        channelId,
        transcriptText,
        transcriptStorageId,
        hasTimestamps: transcriptResult.hasTimestamps,
      });

      return {
        success: true,
        title: metadata.title,
        transcriptLength: transcriptResult.text.length,
        hasTimestamps: transcriptResult.hasTimestamps,
        source: transcriptResult.source,
      };
    } catch (error) {
      console.error("[Transcript] All methods failed:", error);

      // When managed by jobProcessor, let jobProcessor's atomic recordDispatchFailure own retry/fail
      if (!args.managedByJob) {
        await ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId: args.videoId,
          status: "failed",
          errorMessage: error instanceof Error ? error.message : "Failed to fetch transcript",
        });
      }

      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  },
});

export const refetchMetadata = action({
  args: {
    videoId: v.id("videos"),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ skipped?: boolean; updated?: boolean; title: string }> => {
    const video = await ctx.runQuery(internal.videos.getVideoInternal, {
      videoId: args.videoId,
    });

    if (!video) {
      throw new Error("Video not found");
    }

    if (video.title && video.title !== "Loading..." && video.title !== "Unknown Title") {
      return { skipped: true, title: video.title };
    }

    let metadata = await fetchMetadataFromNoembed(video.ytVideoId);

    if (!metadata.title) {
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
