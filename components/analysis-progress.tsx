"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Doc } from "@/convex/_generated/dataModel";

interface AnalysisProgressProps {
  video: Doc<"videos">;
  job: Doc<"analysisJobs"> | null | undefined;
}

const STEPS = [
  { key: "fetching_transcript", label: "Fetching Transcript", description: "Getting video transcript from YouTube" },
  { key: "running_critic", label: "Ruthless Critic", description: "Opus 4.5 analyzing for marketing tactics" },
  { key: "running_extractor", label: "Extractor", description: "Sonnet 4.5 extracting actionable insights" },
  { key: "running_verifier", label: "Verifier", description: "Haiku 4.5 checking for fairness" },
  { key: "indexing_nuggets", label: "Indexing", description: "Saving insights to the library" },
] as const;

export function AnalysisProgress({ video, job }: AnalysisProgressProps) {
  const currentStepIndex = job?.currentStep
    ? STEPS.findIndex((s) => s.key === job.currentStep)
    : -1;

  const progress = job?.currentStep
    ? Math.round(((currentStepIndex + 1) / STEPS.length) * 100)
    : video.status === "pending"
      ? 0
      : 10;

  if (video.status === "failed") {
    return (
      <Card className="border-red-500/50">
        <CardHeader>
          <CardTitle className="text-red-500">Analysis Failed</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">{video.errorMessage || "An unknown error occurred"}</p>
          {job?.lastError && (
            <pre className="mt-4 overflow-auto rounded bg-muted p-4 text-sm">
              {job.lastError}
            </pre>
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
            <span className="font-medium">{progress}%</span>
          </div>
          <Progress value={progress} className="h-2" />
        </div>

        <div className="space-y-4">
          {STEPS.map((step, index) => {
            const isComplete = currentStepIndex > index;
            const isCurrent = currentStepIndex === index;
            const isPending = currentStepIndex < index;

            return (
              <div key={step.key} className="flex items-start gap-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2">
                  {isComplete ? (
                    <svg aria-hidden="true"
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
                  <p className="font-medium">{step.label}</p>
                  <p className="text-sm text-muted-foreground">{step.description}</p>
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
