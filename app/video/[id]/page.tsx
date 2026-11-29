"use client";

import { useParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { AnalysisProgress } from "@/components/analysis-progress";
import dynamicImport from "next/dynamic";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatDuration, formatNumber } from "@/lib/utils";
import { ArrowLeft, Share2, Check } from "lucide-react";
import { useReducer, useRef, useEffect, Suspense } from "react";
import { VideoDetailSkeleton } from "@/components/skeletons";
import {
  deriveVideoPageView,
  INITIAL_SHARE_STATE,
  shareReducer,
  INITIAL_CHANNEL_BULK_STATE,
  channelBulkReducer,
  normalizeClientError,
} from "@/lib/ui-state";

const AnalysisResults = dynamicImport(
  () => import("@/components/analysis-results").then((mod) => ({ default: mod.AnalysisResults })),
  {
    loading: () => <div className="animate-pulse bg-muted h-96 rounded-lg" />,
    ssr: false,
  }
);

function VideoPageContent() {
  const params = useParams();
  const videoId = params.id as Id<"videos">;

  const [shareState, dispatchShare] = useReducer(shareReducer, INITIAL_SHARE_STATE);
  const [retryState, dispatchRetry] = useReducer(channelBulkReducer, INITIAL_CHANNEL_BULK_STATE);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shareGenRef = useRef(0);
  const mountedRef = useRef(true);
  const retryGenRef = useRef(0);
  const retryInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (shareTimerRef.current !== null) {
        clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const video = useQuery(api.videos.getVideo, { videoId });
  const analysis = useQuery(api.analyses.getAnalysisByVideo, { videoId });
  const job = useQuery(api.analysisJobs.getJobByVideo, { videoId });
  const submitVideo = useMutation(api.videos.submitVideo);

  const scheduleShareReset = (gen: number) => {
    if (shareTimerRef.current !== null) {
      clearTimeout(shareTimerRef.current);
    }
    shareTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        dispatchShare({ type: "RESET", requestGen: gen });
      }
    }, 2000);
  };

  const handleShare = async () => {
    const url = window.location.href;
    const nextGen = shareGenRef.current + 1;
    shareGenRef.current = nextGen;
    try {
      await navigator.clipboard.writeText(url);
      if (!mountedRef.current || shareGenRef.current !== nextGen) return;
      dispatchShare({ type: "COPIED", requestGen: nextGen });
      scheduleShareReset(nextGen);
    } catch {
      try {
        const input = document.createElement("input");
        input.value = url;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        document.body.removeChild(input);
        if (!mountedRef.current || shareGenRef.current !== nextGen) return;
        dispatchShare({ type: "COPIED", requestGen: nextGen });
        scheduleShareReset(nextGen);
      } catch {
        if (!mountedRef.current || shareGenRef.current !== nextGen) return;
        dispatchShare({ type: "FAILED", requestGen: nextGen });
        scheduleShareReset(nextGen);
      }
    }
  };

  const handleRetry = async (videoUrl: string) => {
    if (retryInFlightRef.current || retryState.status === "submitting") return;
    retryInFlightRef.current = true;
    const nextGen = retryGenRef.current + 1;
    retryGenRef.current = nextGen;
    dispatchRetry({ type: "SUBMIT_START", requestGen: nextGen });
    try {
      await submitVideo({ url: videoUrl });
      if (!mountedRef.current || retryGenRef.current !== nextGen) return;
      dispatchRetry({ type: "SUBMIT_SUCCEEDED", requestGen: nextGen });
    } catch (err) {
      if (!mountedRef.current || retryGenRef.current !== nextGen) return;
      dispatchRetry({
        type: "SUBMIT_FAILED",
        requestGen: nextGen,
        error: normalizeClientError(err, "Failed to retry analysis"),
      });
    } finally {
      if (retryGenRef.current === nextGen) {
        retryInFlightRef.current = false;
      }
    }
  };

  const view = deriveVideoPageView(video, analysis, job);

  if (view.kind === "loading") {
    return (
      <div className="container py-10">
        <VideoDetailSkeleton />
      </div>
    );
  }

  if (view.kind === "not_found") {
    return (
      <div className="container py-10">
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle>Video Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground">
              We couldn&apos;t find an analysis for this video ID. It may have been removed or the link may be invalid.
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

  const currentVideo = view.video;

  return (
    <div className="container py-10">
      {/* Navigation Bar */}
      <div className="mb-6 flex items-center justify-between">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Home
        </a>
        <Button variant="outline" size="sm" onClick={handleShare} className="gap-2">
          {shareState.status === "copied" ? (
            <>
              <Check className="h-4 w-4 text-green-500" aria-hidden="true" />
              Copied!
            </>
          ) : shareState.status === "failed" ? (
            <>
              <Share2 className="h-4 w-4 text-red-500" aria-hidden="true" />
              Copy failed
            </>
          ) : (
            <>
              <Share2 className="h-4 w-4" aria-hidden="true" />
              Share
            </>
          )}
        </Button>
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Video Info */}
        <div className="lg:col-span-1">
          <Card>
            {currentVideo.thumbnailUrl && (
              <div className="relative aspect-video">
                <img
                  src={currentVideo.thumbnailUrl}
                  alt={currentVideo.title}
                  width={640}
                  height={360}
                  className="h-full w-full rounded-t-lg object-cover"
                />
                {currentVideo.duration && (
                  <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1 py-0.5 text-xs text-white">
                    {formatDuration(currentVideo.duration)}
                  </span>
                )}
              </div>
            )}
            <CardHeader>
              <CardTitle className="text-lg">{currentVideo.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {currentVideo.channelName && (
                <a
                  href={currentVideo.ytChannelId ? `/channel/${currentVideo.ytChannelId}` : "#"}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  {currentVideo.channelName}
                </a>
              )}

              <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                {currentVideo.viewCount && (
                  <span>{formatNumber(currentVideo.viewCount)} views</span>
                )}
                {currentVideo.publishedAt && (
                  <span>{new Date(currentVideo.publishedAt).toLocaleDateString()}</span>
                )}
              </div>

              <a
                href={currentVideo.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                Watch on YouTube
                <svg
                  aria-hidden="true"
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" x2="21" y1="14" y2="3" />
                </svg>
              </a>
            </CardContent>
          </Card>
        </div>

        {/* Analysis Results */}
        <div className="lg:col-span-2">
          {view.kind === "failed" ? (
            <AnalysisProgress
              video={view.video}
              job={view.job}
              onRetry={() => handleRetry(view.video.url)}
              isRetrying={retryState.status === "submitting"}
              retryError={retryState.status === "error" ? retryState.error : null}
            />
          ) : view.kind === "in_progress" ? (
            <AnalysisProgress video={view.video} job={view.job} />
          ) : view.kind === "loading_analysis" ? (
            <div className="animate-pulse bg-muted h-96 rounded-lg" />
          ) : view.kind === "ready" ? (
            <AnalysisResults video={view.video} analysis={view.analysis} />
          ) : (
            <Card>
              <CardContent className="py-10 text-center space-y-4">
                <p className="text-muted-foreground">No analysis available yet</p>
                <a href="/" className="text-sm font-medium text-primary hover:underline">
                  Back to Home
                </a>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VideoPage() {
  return (
    <Suspense fallback={<VideoDetailSkeleton />}>
      <VideoPageContent />
    </Suspense>
  );
}
