"use client";

// Force dynamic rendering to avoid static generation issues with Convex
export const dynamic = "force-dynamic";

import { useParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { VideoCard } from "@/components/video-card";
import { cn, getScoreColor, getScoreBgColor, formatNumber } from "@/lib/utils";
import type { Doc, Id } from "@/convex/_generated/dataModel";

export default function ChannelPage() {
  const params = useParams();
  const ytChannelId = params.id as string;

  const channel = useQuery(api.channels.getChannelByYtId, { ytChannelId });

  // Always call useQuery but with "skip" when channel is not loaded yet
  const videos = useQuery(
    api.videos.listVideosByChannel,
    channel ? { channelId: channel._id, limit: 20 } : "skip"
  );
  const nuggets = useQuery(
    api.nuggets.getNuggetsByChannel,
    channel ? { channelId: channel._id, limit: 10 } : "skip"
  );

  if (!channel) {
    return (
      <div className="container py-10">
        <div className="flex flex-col items-center justify-center space-y-4">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-muted-foreground">Loading channel…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container py-10">
      {/* Channel Header */}
      <div className="flex items-start gap-6">
        {channel.thumbnailUrl && (
          <img
            src={channel.thumbnailUrl}
            alt={channel.name}
            width={96}
            height={96}
            loading="lazy"
            className="h-24 w-24 rounded-full"
          />
        )}
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-balance">{channel.name}</h1>
          {channel.ytHandle && (
            <p className="text-muted-foreground">@{channel.ytHandle}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-muted-foreground">
            {channel.subscriberCount && (
              <span>{formatNumber(channel.subscriberCount)} subscribers</span>
            )}
            <span>{channel.totalVideosAnalyzed} videos analyzed</span>
          </div>
        </div>
      </div>

      {/* Channel Scores */}
      {channel.avgDeceptionScore !== undefined && channel.avgSubstanceScore !== undefined && (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className={cn("border-2", getScoreBgColor(channel.avgDeceptionScore, "deception"))}>
            <CardHeader className="pb-2">
              <CardDescription>Avg Deception</CardDescription>
              <CardTitle className={cn("text-3xl", getScoreColor(channel.avgDeceptionScore, "deception"))}>
                {channel.avgDeceptionScore}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card className={cn("border-2", getScoreBgColor(channel.avgSubstanceScore, "substance"))}>
            <CardHeader className="pb-2">
              <CardDescription>Avg Substance</CardDescription>
              <CardTitle className={cn("text-3xl", getScoreColor(channel.avgSubstanceScore, "substance"))}>
                {channel.avgSubstanceScore}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Videos Analyzed</CardDescription>
              <CardTitle className="text-3xl">{channel.totalVideosAnalyzed}</CardTitle>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Trust Rating</CardDescription>
              <CardTitle className="text-3xl">
                {channel.avgDeceptionScore <= 30
                  ? "High"
                  : channel.avgDeceptionScore <= 60
                    ? "Medium"
                    : "Low"}
              </CardTitle>
            </CardHeader>
          </Card>
        </div>
      )}

      {/* Top Insights from Channel */}
      {nuggets && nuggets.length > 0 && (
        <div className="mt-10">
          <h2 className="mb-4 text-xl font-semibold">Top Insights</h2>
          <div className="grid gap-3">
            {nuggets.map((nugget: { _id: Id<"nuggets">; insight: string; conditionsWhenTrue?: string; category: string; confidence: number }) => (
              <Card key={nugget._id} className="border-l-4 border-l-green-500">
                <CardContent className="py-4">
                  <p className="font-medium">{nugget.insight}</p>
                  {nugget.conditionsWhenTrue && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {nugget.conditionsWhenTrue}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs">{nugget.category}</span>
                    <span className="text-xs text-muted-foreground">
                      {Math.round(nugget.confidence * 100)}% confidence
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Analyzed Videos */}
      {videos && videos.length > 0 && (
        <div className="mt-10">
          <h2 className="mb-4 text-xl font-semibold">Analyzed Videos</h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {videos.map((video: Doc<"videos">) => (
              <VideoCard key={video._id} video={video} />
            ))}
          </div>
        </div>
      )}

      {(!videos || videos.length === 0) && (
        <Card className="mt-10">
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">No videos analyzed from this channel yet</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
