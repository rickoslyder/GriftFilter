"use client";

import { useParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { VideoCard } from "@/components/video-card";
import { cn, getScoreColor, getScoreBgColor, formatNumber } from "@/lib/utils";
import { TrendingUp, TrendingDown, Minus, RefreshCw, Loader2, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useReducer, useRef, useEffect } from "react";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { formatTrustRatingLabel } from "@/convex/domain/scoring";
import {
  deriveChannelPageView,
  INITIAL_CHANNEL_BULK_STATE,
  channelBulkReducer,
  isChannelJobActive,
  normalizeClientError,
} from "@/lib/ui-state";

export default function ChannelPage() {
  const params = useParams();
  const ytChannelId = params.id as string;

  const [bulkState, dispatchBulk] = useReducer(channelBulkReducer, INITIAL_CHANNEL_BULK_STATE);
  const mountedRef = useRef(true);
  const activeGenRef = useRef(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const channel = useQuery(api.channels.getChannelByYtId, { ytChannelId });

  const videos = useQuery(
    api.videos.listVideosByChannel,
    channel ? { channelId: channel._id, limit: 20 } : "skip"
  );
  const nuggets = useQuery(
    api.nuggets.getNuggetsByChannel,
    channel ? { channelId: channel._id, limit: 10 } : "skip"
  );
  const channelJob = useQuery(
    api.channelJobs.getChannelJobByChannel,
    channel ? { channelId: channel._id } : "skip"
  );

  const submitChannelJob = useMutation(api.channelJobs.submitChannelJob);

  const view = deriveChannelPageView(channel);
  const isJobActive = isChannelJobActive(channelJob);
  const isSubmitting = bulkState.status === "submitting";

  const handleBulkAnalysis = async () => {
    if (view.kind !== "ready" || inFlightRef.current || isSubmitting || isJobActive) return;

    inFlightRef.current = true;
    const nextGen = activeGenRef.current + 1;
    activeGenRef.current = nextGen;
    dispatchBulk({ type: "SUBMIT_START", requestGen: nextGen });

    try {
      const result = await submitChannelJob({
        ytChannelId: view.channel.ytChannelId,
        channelName: view.channel.name,
        maxVideos: 10,
        includeShorts: false,
      });

      if (!mountedRef.current || activeGenRef.current !== nextGen) return;

      if (!result.success) {
        dispatchBulk({
          type: "SUBMIT_FAILED",
          requestGen: nextGen,
          error: result.error || "Failed to start channel analysis",
        });
        return;
      }

      dispatchBulk({ type: "SUBMIT_SUCCEEDED", requestGen: nextGen });
    } catch (err) {
      if (!mountedRef.current || activeGenRef.current !== nextGen) return;
      dispatchBulk({
        type: "SUBMIT_FAILED",
        requestGen: nextGen,
        error: normalizeClientError(err, "Failed to start channel analysis"),
      });
    } finally {
      if (activeGenRef.current === nextGen) {
        inFlightRef.current = false;
      }
    }
  };

  if (view.kind === "loading") {
    return (
      <div className="container py-10">
        <div className="flex flex-col items-center justify-center space-y-4">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-muted-foreground">Loading channel…</p>
        </div>
      </div>
    );
  }

  if (view.kind === "not_found") {
    return (
      <div className="container py-10">
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle>Channel Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground">
              No analyzed channel was found for ID &ldquo;{ytChannelId}&rdquo;. Analyze a video from this channel first to populate its profile.
            </p>
            <a
              href="/"
              className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Home
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  const currentChannel = view.channel;

  return (
    <div className="container py-10">
      {/* Channel Header */}
      <div className="flex items-start gap-6">
        {currentChannel.thumbnailUrl && (
          <img
            src={currentChannel.thumbnailUrl}
            alt={currentChannel.name}
            width={96}
            height={96}
            loading="lazy"
            className="h-24 w-24 rounded-full"
          />
        )}
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-balance">{currentChannel.name}</h1>
          {currentChannel.ytHandle && (
            <p className="text-muted-foreground">@{currentChannel.ytHandle}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-muted-foreground">
            {currentChannel.subscriberCount && (
              <span>{formatNumber(currentChannel.subscriberCount)} subscribers</span>
            )}
            <span>{currentChannel.totalVideosAnalyzed} videos analyzed</span>
          </div>
          <div className="mt-4 space-y-2">
            <Button
              onClick={handleBulkAnalysis}
              disabled={isSubmitting || isJobActive}
              variant={isJobActive ? "secondary" : "default"}
              size="sm"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  Submitting...
                </>
              ) : isJobActive ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  Analyzing ({channelJob?.videosProcessed ?? 0}/{channelJob?.totalVideos ?? "?"})
                </>
              ) : (
                <>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Analyze Latest 10 Videos
                </>
              )}
            </Button>
            {bulkState.status === "error" && (
              <p className="text-sm text-red-500" role="alert">
                {bulkState.error}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Channel Scores */}
      {currentChannel.avgDeceptionScore !== undefined &&
        currentChannel.avgSubstanceScore !== undefined && (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card
              className={cn(
                "border-2",
                getScoreBgColor(currentChannel.avgDeceptionScore, "deception")
              )}
            >
              <CardHeader className="pb-2">
                <CardDescription>Avg Deception</CardDescription>
                <CardTitle
                  className={cn(
                    "text-3xl",
                    getScoreColor(currentChannel.avgDeceptionScore, "deception")
                  )}
                >
                  {currentChannel.avgDeceptionScore}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card
              className={cn(
                "border-2",
                getScoreBgColor(currentChannel.avgSubstanceScore, "substance")
              )}
            >
              <CardHeader className="pb-2">
                <CardDescription>Avg Substance</CardDescription>
                <CardTitle
                  className={cn(
                    "text-3xl",
                    getScoreColor(currentChannel.avgSubstanceScore, "substance")
                  )}
                >
                  {currentChannel.avgSubstanceScore}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Videos Analyzed</CardDescription>
                <CardTitle className="text-3xl">{currentChannel.totalVideosAnalyzed}</CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Trust Rating</CardDescription>
                <CardTitle className="text-3xl">
                  {view.trustRating ? formatTrustRatingLabel(view.trustRating) : "—"}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>
        )}

      {/* Trend & Themes Row */}
      {(currentChannel.substanceTrend || currentChannel.topRepeatedPhrases) && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {currentChannel.substanceTrend && (
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Quality Trend</CardDescription>
                <div className="flex items-center gap-2">
                  {currentChannel.substanceTrend === "improving" && (
                    <>
                      <TrendingUp className="h-5 w-5 text-green-500" aria-hidden="true" />
                      <CardTitle className="text-xl text-green-600 dark:text-green-400">
                        Improving
                      </CardTitle>
                    </>
                  )}
                  {currentChannel.substanceTrend === "declining" && (
                    <>
                      <TrendingDown className="h-5 w-5 text-red-500" aria-hidden="true" />
                      <CardTitle className="text-xl text-red-600 dark:text-red-400">
                        Declining
                      </CardTitle>
                    </>
                  )}
                  {currentChannel.substanceTrend === "stable" && (
                    <>
                      <Minus className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                      <CardTitle className="text-xl text-muted-foreground">Stable</CardTitle>
                    </>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  Based on last 3 videos vs previous 3
                </p>
              </CardContent>
            </Card>
          )}

          {currentChannel.topRepeatedPhrases && (
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Common Themes</CardDescription>
                <CardTitle className="text-base font-normal">
                  {currentChannel.topRepeatedPhrases}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  Most frequently mentioned topics across all analyzed videos
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Top Insights from Channel */}
      {nuggets && nuggets.length > 0 && (
        <div className="mt-10">
          <h2 className="mb-4 text-xl font-semibold">Top Insights</h2>
          <div className="grid gap-3">
            {nuggets.map(
              (nugget: {
                _id: Id<"nuggets">;
                insight: string;
                conditionsWhenTrue?: string;
                category: string;
                confidence: number;
              }) => (
                <Card key={nugget._id} className="border-l-4 border-l-green-500">
                  <CardContent className="py-4">
                    <p className="font-medium">{nugget.insight}</p>
                    {nugget.conditionsWhenTrue && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        {nugget.conditionsWhenTrue}
                      </p>
                    )}
                    <div className="mt-2 flex items-center gap-2">
                      <span className="rounded bg-muted px-2 py-0.5 text-xs">
                        {nugget.category}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {Math.round(nugget.confidence * 100)}% confidence
                      </span>
                    </div>
                  </CardContent>
                </Card>
              )
            )}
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

      {videos !== undefined && videos.length === 0 && (
        <Card className="mt-10">
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">No videos analyzed from this channel yet</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
