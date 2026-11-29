"use client";

import { useReducer, useMemo, useRef, useEffect, Suspense } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useQueryState } from "nuqs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VideoCard } from "@/components/video-card";
import { HomePageSkeleton } from "@/components/skeletons";
import { extractYouTubeId } from "@/lib/utils";
import {
  INITIAL_VIDEO_SUBMIT_STATE,
  videoSubmitReducer,
  isVideoSubmitBusy,
  normalizeClientError,
} from "@/lib/ui-state";
import { Search, X } from "lucide-react";

function HomePageContent() {
  const [submitState, dispatch] = useReducer(videoSubmitReducer, INITIAL_VIDEO_SUBMIT_STATE);
  const mountedRef = useRef(true);
  const activeGenRef = useRef(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        inFlightRef.current = false;
        const nextGen = activeGenRef.current + 1;
        activeGenRef.current = nextGen;
        dispatch({ type: "RESET", requestGen: nextGen });
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, []);

  // URL-synced search query: /?q=searchterm
  const [searchQuery, setSearchQuery] = useQueryState("q", { defaultValue: "" });

  const submitVideo = useMutation(api.videos.submitVideo);
  const recentVideosWithAnalyses = useQuery(api.videos.listRecentVideosWithAnalyses, { limit: 20 });

  const filteredVideos = useMemo(() => {
    if (!recentVideosWithAnalyses || !searchQuery.trim()) {
      return recentVideosWithAnalyses;
    }
    const query = searchQuery.toLowerCase();
    return recentVideosWithAnalyses.filter(({ video }) => {
      const titleMatch = video.title?.toLowerCase().includes(query);
      const channelMatch = video.channelName?.toLowerCase().includes(query);
      return titleMatch || channelMatch;
    });
  }, [recentVideosWithAnalyses, searchQuery]);

  const busy = isVideoSubmitBusy(submitState);
  const errorMessage =
    submitState.status === "validation_error" || submitState.status === "error"
      ? submitState.error
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || busy) return;

    const candidateUrl = submitState.url.trim();
    const ytId = extractYouTubeId(candidateUrl);
    const gen = activeGenRef.current + 1;
    activeGenRef.current = gen;
    dispatch({ type: "SUBMIT_BEGIN", requestGen: gen });
    if (!ytId) return;

    inFlightRef.current = true;
    try {
      const result = await submitVideo({ url: candidateUrl });
      if (!mountedRef.current || activeGenRef.current !== gen) return;
      dispatch({ type: "SUBMIT_SUCCEEDED", requestGen: gen, videoId: result.videoId });
      window.location.href = `/video/${result.videoId}`;
    } catch (err) {
      if (activeGenRef.current === gen) {
        inFlightRef.current = false;
      }
      if (!mountedRef.current || activeGenRef.current !== gen) return;
      dispatch({
        type: "SUBMIT_FAILED",
        requestGen: gen,
        error: normalizeClientError(err, "Failed to submit video"),
      });
    }
  };

  return (
    <div className="container py-10">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl text-balance">
          Which YouTube gurus are{" "}
          <span className="text-red-500">full of shit</span>?
        </h1>
        <p className="mt-4 text-lg text-muted-foreground">
          GriftFilter analyzes educational and self-improvement videos, separating genuine
          insights from marketing fluff. Paste a YouTube URL to get started.
        </p>
      </div>

      <Card className="mx-auto mt-10 max-w-xl">
        <CardHeader>
          <CardTitle>Analyze a Video</CardTitle>
          <CardDescription>
            Enter a YouTube URL or video ID to get a brutal, evidence-based analysis
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex gap-2">
            <Input
              type="text"
              inputMode="url"
              name="youtube-url"
              autoComplete="url"
              spellCheck={false}
              placeholder="https://youtube.com/watch?v=…"
              value={submitState.url}
              onChange={(e) => dispatch({ type: "EDIT_URL", url: e.target.value })}
              disabled={busy}
              className="flex-1"
              aria-label="YouTube video URL"
            />
            <Button type="submit" disabled={busy}>
              {submitState.status === "redirecting"
                ? "Opening…"
                : submitState.status === "submitting"
                  ? "Analyzing…"
                  : "Analyze"}
            </Button>
          </form>
          {errorMessage && (
            <p className="mt-2 text-sm text-red-500" role="alert">
              {errorMessage}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="mt-16">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-6">
          <h2 className="text-2xl font-semibold">Recently Analyzed</h2>
          <div className="relative w-full sm:w-64">
            <Search
              className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              name="search"
              autoComplete="off"
              placeholder="Search videos..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-9"
              aria-label="Search videos"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {recentVideosWithAnalyses === undefined ? (
          <HomePageSkeleton />
        ) : filteredVideos && filteredVideos.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredVideos.map(({ video, analysis }) => (
              <VideoCard key={video._id} video={video} analysis={analysis} />
            ))}
          </div>
        ) : searchQuery ? (
          <p className="text-center text-muted-foreground py-8">
            No videos found matching &ldquo;{searchQuery}&rdquo;
          </p>
        ) : (
          <p className="text-center text-muted-foreground py-8">
            No videos analyzed yet. Submit a YouTube URL to get started!
          </p>
        )}
      </div>
    </div>
  );
}

// Wrap in Suspense for nuqs (required for useQueryState)
export default function HomePage() {
  return (
    <Suspense fallback={<HomePageSkeleton />}>
      <HomePageContent />
    </Suspense>
  );
}
