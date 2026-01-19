"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatDuration, getScoreColor, getScoreBgColor } from "@/lib/utils";
import { Doc } from "@/convex/_generated/dataModel";

interface VideoCardProps {
  video: Doc<"videos">;
  // Pre-fetched analysis to avoid N+1 queries (optional for backward compatibility)
  analysis?: Doc<"analyses"> | null;
}

export function VideoCard({ video, analysis: prefetchedAnalysis }: VideoCardProps) {
  // Only fetch if analysis wasn't pre-fetched (backward compatibility)
  const fetchedAnalysis = useQuery(
    api.analyses.getAnalysisByVideo,
    prefetchedAnalysis === undefined ? { videoId: video._id } : "skip"
  );
  const analysis = prefetchedAnalysis !== undefined ? prefetchedAnalysis : fetchedAnalysis;

  return (
    <a href={`/video/${video._id}`}>
      <Card className="overflow-hidden transition-shadow hover:shadow-lg">
        {video.thumbnailUrl && (
          <div className="relative aspect-video">
            <img
              src={video.thumbnailUrl}
              alt={video.title}
              width={320}
              height={180}
              loading="lazy"
              className="h-full w-full object-cover"
            />
            {video.duration && (
              <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1 py-0.5 text-xs text-white">
                {formatDuration(video.duration)}
              </span>
            )}
          </div>
        )}
        <CardHeader className="pb-2">
          <CardTitle className="line-clamp-2 text-base">{video.title}</CardTitle>
          {video.channelName && (
            <p className="text-sm text-muted-foreground">{video.channelName}</p>
          )}
        </CardHeader>
        <CardContent>
          {video.status === "completed" && analysis ? (
            <div className="flex gap-4">
              <div
                className={cn(
                  "flex flex-col items-center rounded-md px-3 py-2",
                  getScoreBgColor(analysis.deceptionScore, "deception")
                )}
              >
                <span className={cn("text-lg font-bold", getScoreColor(analysis.deceptionScore, "deception"))}>
                  {analysis.deceptionScore}
                </span>
                <span className="text-xs text-muted-foreground">Grift</span>
              </div>
              <div
                className={cn(
                  "flex flex-col items-center rounded-md px-3 py-2",
                  getScoreBgColor(analysis.substanceScore, "substance")
                )}
              >
                <span className={cn("text-lg font-bold", getScoreColor(analysis.substanceScore, "substance"))}>
                  {analysis.substanceScore}
                </span>
                <span className="text-xs text-muted-foreground">Substance</span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 animate-pulse rounded-full bg-yellow-500" />
              <span className="text-sm text-muted-foreground">
                {video.status === "pending" && "Queued"}
                {video.status === "fetching_transcript" && "Fetching transcript…"}
                {video.status === "analyzing" && "Analyzing…"}
                {video.status === "failed" && "Failed"}
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    </a>
  );
}
