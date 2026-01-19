"use client";

// Force dynamic rendering to avoid static generation issues with Convex
export const dynamic = "force-dynamic";

import { Suspense } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useQueryState, parseAsStringEnum } from "nuqs";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import dynamicImport from "next/dynamic";
import { LeaderboardSkeleton } from "@/components/skeletons";

const VideoCard = dynamicImport(
  () => import("@/components/video-card").then(mod => ({ default: mod.VideoCard })),
  { loading: () => <div className="animate-pulse bg-muted h-32 rounded-lg" /> }
);
import { cn, getScoreColor, getScoreBgColor } from "@/lib/utils";
import type { Doc, Id } from "@/convex/_generated/dataModel";

type AnalysisWithVideo = {
  analysis: Doc<"analyses">;
  video: Doc<"videos"> | null;
};

const tabParser = parseAsStringEnum(["grifters", "substantive"] as const).withDefault("grifters");

function LeaderboardContent() {
  // URL-synced tab state: /leaderboard?tab=substantive
  const [activeTab, setActiveTab] = useQueryState("tab", tabParser);

  const topGrifters = useQuery(api.analyses.listTopGrifters, { limit: 20 });
  const mostSubstantive = useQuery(api.analyses.listMostSubstantive, { limit: 20 });

  const isLoading = topGrifters === undefined || mostSubstantive === undefined;

  return (
    <div className="container py-10">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-balance">Leaderboard</h1>
        <p className="mt-2 text-muted-foreground">
          Discover the best and worst of YouTube educational content
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "grifters" | "substantive" | null)}>
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="grifters" className="gap-2">
            <span className="text-red-500">🚨</span> Top Grifters
          </TabsTrigger>
          <TabsTrigger value="substantive" className="gap-2">
            <span className="text-green-500">✨</span> Most Substantive
          </TabsTrigger>
        </TabsList>

        <TabsContent value="grifters" className="mt-6">
          <div className="mb-4">
            <p className="text-sm text-muted-foreground">
              Videos with the highest deception scores. These creators are full of marketing tactics and misleading claims.
            </p>
          </div>

          {isLoading ? (
            <LeaderboardSkeleton />
          ) : topGrifters && topGrifters.length > 0 ? (
            <div className="space-y-4">
              {topGrifters.map((item: AnalysisWithVideo, index: number) => (
                item.video && (
                  <LeaderboardEntry
                    key={item.analysis._id}
                    rank={index + 1}
                    video={item.video}
                    analysis={item.analysis}
                    type="grifter"
                  />
                )
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="py-12 text-center">
                <p className="text-muted-foreground">No analyzed videos yet. Submit a video to get started!</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="substantive" className="mt-6">
          <div className="mb-4">
            <p className="text-sm text-muted-foreground">
              Videos with the highest substance scores. These creators deliver real, actionable value.
            </p>
          </div>

          {isLoading ? (
            <LeaderboardSkeleton />
          ) : mostSubstantive && mostSubstantive.length > 0 ? (
            <div className="space-y-4">
              {mostSubstantive.map((item: AnalysisWithVideo, index: number) => (
                item.video && (
                  <LeaderboardEntry
                    key={item.analysis._id}
                    rank={index + 1}
                    video={item.video}
                    analysis={item.analysis}
                    type="substantive"
                  />
                )
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="py-12 text-center">
                <p className="text-muted-foreground">No analyzed videos yet. Submit a video to get started!</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// Wrap in Suspense for nuqs
export default function LeaderboardPage() {
  return (
    <Suspense fallback={<LeaderboardSkeleton />}>
      <LeaderboardContent />
    </Suspense>
  );
}

function LeaderboardEntry({
  rank,
  video,
  analysis,
  type,
}: {
  rank: number;
  video: Doc<"videos">;
  analysis: Doc<"analyses">;
  type: "grifter" | "substantive";
}) {
  const score = type === "grifter" ? analysis.deceptionScore : analysis.substanceScore;
  const scoreType = type === "grifter" ? "deception" : "substance";

  return (
    <Card className={cn(
      "transition-colors hover:bg-muted/50",
      type === "grifter" && "border-l-4 border-l-red-500",
      type === "substantive" && "border-l-4 border-l-green-500"
    )}>
      <CardContent className="flex items-center gap-4 py-4">
        {/* Rank Badge */}
        <div className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-bold",
          rank === 1 && type === "grifter" && "bg-red-500 text-white",
          rank === 1 && type === "substantive" && "bg-green-500 text-white",
          rank === 2 && "bg-gray-300 text-gray-800",
          rank === 3 && "bg-amber-500 text-white",
          rank > 3 && "bg-muted text-muted-foreground"
        )}>
          {rank}
        </div>

        {/* Thumbnail */}
        {video.thumbnailUrl && (
          <a href={`/video/${video._id}`} className="shrink-0">
            <img
              src={video.thumbnailUrl}
              alt={video.title || "Video thumbnail"}
              width={112}
              height={63}
              loading="lazy"
              className="h-16 w-28 rounded object-cover"
            />
          </a>
        )}

        {/* Video Info */}
        <div className="min-w-0 flex-1">
          <a href={`/video/${video._id}`} className="hover:underline">
            <h3 className="truncate font-semibold">{video.title || "Untitled Video"}</h3>
          </a>
          {video.channelName && (
            <p className="truncate text-sm text-muted-foreground">{video.channelName}</p>
          )}
          <p className="mt-1 text-xs italic text-muted-foreground line-clamp-1">
            {analysis.overallTake.slice(0, 100)}…
          </p>
        </div>

        {/* Score */}
        <div className={cn(
          "shrink-0 rounded-lg px-4 py-2 text-center",
          getScoreBgColor(score, scoreType)
        )}>
          <div className={cn("text-2xl font-bold", getScoreColor(score, scoreType))}>
            {score}
          </div>
          <div className="text-xs text-muted-foreground">
            {type === "grifter" ? "Deception" : "Substance"}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
