"use client";

// Force dynamic rendering to avoid static generation issues with Convex
export const dynamic = "force-dynamic";

import { useParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { AnalysisProgress } from "@/components/analysis-progress";
import dynamicImport from "next/dynamic";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const AnalysisResults = dynamicImport(
  () => import("@/components/analysis-results").then(mod => ({ default: mod.AnalysisResults })),
  {
    loading: () => <div className="animate-pulse bg-muted h-96 rounded-lg" />,
    ssr: false
  }
);
import { Button } from "@/components/ui/button";
import { formatDuration, formatNumber } from "@/lib/utils";
import { ArrowLeft, Share2, Check } from "lucide-react";
import { useState, Suspense } from "react";
import { VideoDetailSkeleton } from "@/components/skeletons";

function VideoPageContent() {
  const params = useParams();
  const videoId = params.id as Id<"videos">;
  const [copied, setCopied] = useState(false);

  const video = useQuery(api.videos.getVideo, { videoId });
  const analysis = useQuery(api.analyses.getAnalysisByVideo, { videoId });
  const job = useQuery(api.analysisJobs.getJobByVideo, { videoId });

  const handleShare = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for browsers that don't support clipboard API
      const input = document.createElement("input");
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!video) {
    return (
      <div className="container py-10">
        <VideoDetailSkeleton />
      </div>
    );
  }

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
        <Button
          variant="outline"
          size="sm"
          onClick={handleShare}
          className="gap-2"
        >
          {copied ? (
            <>
              <Check className="h-4 w-4 text-green-500" aria-hidden="true" />
              Copied!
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
            {video.thumbnailUrl && (
              <div className="relative aspect-video">
                <img
                  src={video.thumbnailUrl}
                  alt={video.title}
                  width={640}
                  height={360}
                  className="h-full w-full rounded-t-lg object-cover"
                />
                {video.duration && (
                  <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1 py-0.5 text-xs text-white">
                    {formatDuration(video.duration)}
                  </span>
                )}
              </div>
            )}
            <CardHeader>
              <CardTitle className="text-lg">{video.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {video.channelName && (
                <a
                  href={video.ytChannelId ? `/channel/${video.ytChannelId}` : "#"}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  {video.channelName}
                </a>
              )}

              <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                {video.viewCount && <span>{formatNumber(video.viewCount)} views</span>}
                {video.publishedAt && (
                  <span>{new Date(video.publishedAt).toLocaleDateString()}</span>
                )}
              </div>

              <a
                href={video.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                Watch on YouTube
                <svg aria-hidden="true"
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
          {video.status !== "completed" ? (
            <AnalysisProgress video={video} job={job} />
          ) : analysis ? (
            <AnalysisResults video={video} analysis={analysis} />
          ) : (
            <Card>
              <CardContent className="py-10 text-center">
                <p className="text-muted-foreground">No analysis available yet</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

// Wrap in Suspense for nuqs (used by AnalysisResults for section tabs)
export default function VideoPage() {
  return (
    <Suspense fallback={<VideoDetailSkeleton />}>
      <VideoPageContent />
    </Suspense>
  );
}
