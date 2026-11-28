"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Doc } from "@/convex/_generated/dataModel";
import { deriveAnalysisProgress } from "@/lib/ui-state";
import { RefreshCw, Loader2 } from "lucide-react";

interface AnalysisProgressProps {
  video: Doc<"videos">;
  job: Doc<"analysisJobs"> | null | undefined;
  onRetry?: () => void;
  isRetrying?: boolean;
  retryError?: string | null;
}

export function AnalysisProgress({
  video,
  job,
  onRetry,
  isRetrying = false,
  retryError = null,
}: AnalysisProgressProps) {
  const { progressPercent, steps } = deriveAnalysisProgress(video, job);
  const isFailed = video.status === "failed" || (video.status !== "completed" && job?.status === "failed");

  if (isFailed) {
    return (
      <Card className="border-red-500/50">
        <CardHeader>
          <CardTitle className="text-red-500">Analysis Failed</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-muted-foreground">
            {video.errorMessage || job?.lastError || "An unknown error occurred"}
          </p>
          {job?.lastError && job.lastError !== video.errorMessage && (
            <pre className="overflow-auto rounded bg-muted p-4 text-sm">
              {job.lastError}
            </pre>
          )}
          {retryError && (
            <p className="text-sm text-red-500" role="alert">
              {retryError}
            </p>
          )}
          {onRetry && (
            <Button
              onClick={onRetry}
              disabled={isRetrying}
              variant="outline"
              size="sm"
              className="gap-2"
            >
              {isRetrying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Retrying…
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Retry Analysis
                </>
              )}
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Analyzing Video</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Progress</span>
            <span className="font-medium">{progressPercent}%</span>
          </div>
          <Progress value={progressPercent} className="h-2" />
        </div>

        <div className="space-y-4">
          {steps.map((step, index) => {
            const isComplete = step.state === "complete";
            const isCurrent = step.state === "current";
            const isPending = step.state === "pending";

            return (
              <div key={step.meta.key} className="flex items-start gap-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2">
                  {isComplete ? (
                    <svg
                      aria-hidden="true"
                      className="h-4 w-4 text-green-500"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  ) : isCurrent ? (
                    <div className="h-3 w-3 animate-pulse rounded-full bg-primary" />
                  ) : (
                    <span className="text-xs text-muted-foreground">{index + 1}</span>
                  )}
                </div>
                <div className={isPending ? "opacity-50" : ""}>
                  <p className="font-medium">{step.meta.label}</p>
                  <p className="text-sm text-muted-foreground">{step.meta.description}</p>
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-center text-sm text-muted-foreground">
          This typically takes 30-60 seconds depending on video length
        </p>
      </CardContent>
    </Card>
  );
}
