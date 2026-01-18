"use client";

// Force dynamic rendering to avoid static generation issues with Convex
export const dynamic = "force-dynamic";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VideoCard } from "@/components/video-card";
import { extractYouTubeId } from "@/lib/utils";
import type { Doc } from "@/convex/_generated/dataModel";

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submitVideo = useMutation(api.videos.submitVideo);
  const recentVideos = useQuery(api.videos.listRecentVideos, { limit: 10 });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const ytId = extractYouTubeId(url);
    if (!ytId) {
      setError("Please enter a valid YouTube URL");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitVideo({ url });
      if (result.alreadyExists) {
        window.location.href = `/video/${result.videoId}`;
      } else {
        window.location.href = `/video/${result.videoId}`;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit video");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="container py-10">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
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
            Enter a YouTube URL to get a brutal, evidence-based analysis
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex gap-2">
            <Input
              type="text"
              placeholder="https://youtube.com/watch?v=..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="flex-1"
            />
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Analyzing..." : "Analyze"}
            </Button>
          </form>
          {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
        </CardContent>
      </Card>

      {recentVideos && recentVideos.length > 0 && (
        <div className="mt-16">
          <h2 className="mb-6 text-2xl font-semibold">Recently Analyzed</h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {recentVideos.map((video: Doc<"videos">) => (
              <VideoCard key={video._id} video={video} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
