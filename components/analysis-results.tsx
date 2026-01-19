"use client";

import { useQueryState, parseAsStringEnum } from "nuqs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { cn, getScoreColor, getScoreBgColor } from "@/lib/utils";
import { Doc } from "@/convex/_generated/dataModel";
import { AlertTriangle, Lightbulb, ListChecks, SkipForward } from "lucide-react";

const sectionParser = parseAsStringEnum(["misleading", "nuggets", "playbook", "skipped"] as const).withDefault("misleading");

interface AnalysisResultsProps {
  video: Doc<"videos">;
  analysis: Doc<"analyses">;
}

interface MisleadingPoint {
  claim: string;
  quote: string;
  timestamp?: string;
  why_misleading: string;
  what_would_make_it_true?: string;
  severity: "minor" | "moderate" | "major" | "egregious";
}

interface ValidNugget {
  insight: string;
  quote: string;
  timestamp?: string;
  conditions_when_true: string;
  confidence: number;
}

interface PlaybookStep {
  step_number: number;
  action: string;
  details: string;
  tools_needed: string[];
  prerequisites: string[];
  time_estimate: string;
  cost_estimate: string;
  failure_modes: string[];
}

interface Checklist {
  title: string;
  context: string;
  items: string[];
}

// CRITICAL FIX: Safe JSON parsing with error handling
function safeJsonParse<T>(json: string | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch (error) {
    console.error("JSON parse error:", error, "Input:", json?.slice(0, 100));
    return fallback;
  }
}

// Validate and clamp score to 0-100
function validateScore(score: number | undefined): number {
  if (score === undefined || score === null || isNaN(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function AnalysisResults({ video, analysis }: AnalysisResultsProps) {
  // URL-synced section tab: /video/[id]?section=playbook
  const [activeSection, setActiveSection] = useQueryState("section", sectionParser);

  // Safely parse all JSON fields with fallbacks
  const misleadingPoints = safeJsonParse<MisleadingPoint[]>(analysis.misleadingPoints, []);
  const validNuggets = safeJsonParse<ValidNugget[]>(analysis.validNuggetsRaw, []);
  const hardPartsSkipped = safeJsonParse<string[]>(analysis.hardPartsSkipped, []);
  const actionPlaybook = safeJsonParse<PlaybookStep[]>(analysis.actionPlaybook, []);
  const checklists = safeJsonParse<Checklist[]>(analysis.checklists, []);
  const whatToIgnore = safeJsonParse<string[]>(analysis.whatToIgnore, []);

  // Validate scores
  const deceptionScore = validateScore(analysis.deceptionScore);
  const substanceScore = validateScore(analysis.substanceScore);

  return (
    <div className="space-y-6">
      {/* Score Cards */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className={cn("border-2", getScoreBgColor(deceptionScore, "deception"))}>
          <CardHeader className="pb-2">
            <CardDescription>Deception Score</CardDescription>
            <div className="flex items-end gap-2">
              <CardTitle className={cn("text-4xl", getScoreColor(deceptionScore, "deception"))}>
                {deceptionScore}
              </CardTitle>
              <span className="mb-1 text-lg text-muted-foreground">/100</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress
              value={deceptionScore}
              className="h-2"
              indicatorClassName={cn(
                deceptionScore >= 70 ? "bg-red-500" :
                deceptionScore >= 40 ? "bg-orange-500" :
                "bg-green-500"
              )}
            />
            <p className="text-sm text-muted-foreground">
              {deceptionScore >= 70
                ? "High grift detected. Major claims are exaggerated or misleading."
                : deceptionScore >= 40
                  ? "Moderate marketing spin. Some legitimate content buried under hype."
                  : "Relatively honest. Claims are mostly realistic and properly caveated."}
            </p>
          </CardContent>
        </Card>

        <Card className={cn("border-2", getScoreBgColor(substanceScore, "substance"))}>
          <CardHeader className="pb-2">
            <CardDescription>Substance Score</CardDescription>
            <div className="flex items-end gap-2">
              <CardTitle className={cn("text-4xl", getScoreColor(substanceScore, "substance"))}>
                {substanceScore}
              </CardTitle>
              <span className="mb-1 text-lg text-muted-foreground">/100</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress
              value={substanceScore}
              className="h-2"
              indicatorClassName={cn(
                substanceScore >= 70 ? "bg-green-500" :
                substanceScore >= 40 ? "bg-yellow-500" :
                "bg-red-500"
              )}
            />
            <p className="text-sm text-muted-foreground">
              {substanceScore >= 70
                ? "Genuinely valuable content. Multiple actionable insights."
                : substanceScore >= 40
                  ? "Some useful takeaways, but not groundbreaking."
                  : "Low substance. Mostly filler and self-promotion."}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Overall Take */}
      <Card>
        <CardHeader>
          <CardTitle>The Verdict</CardTitle>
        </CardHeader>
        <CardContent>
          <blockquote className="border-l-4 border-primary pl-4 text-lg italic break-words">
            {analysis.overallTake}
          </blockquote>
          {analysis.fairTake && (
            <div className="mt-4 rounded bg-muted p-4">
              <p className="text-sm font-medium text-muted-foreground">Fair Take (Verifier Adjusted)</p>
              <p className="mt-1 break-words">{analysis.fairTake}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detailed Analysis */}
      <Tabs value={activeSection} onValueChange={(v) => setActiveSection(v as typeof activeSection)} className="w-full">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="misleading" className="gap-1.5 text-xs sm:text-sm">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 hidden sm:inline" />
            <span className="hidden sm:inline">Misleading</span>
            <span className="sm:hidden">🚨</span>
            <span className="tabular-nums">({misleadingPoints.length})</span>
          </TabsTrigger>
          <TabsTrigger value="nuggets" className="gap-1.5 text-xs sm:text-sm">
            <Lightbulb aria-hidden="true" className="h-4 w-4 hidden sm:inline" />
            <span className="hidden sm:inline">Nuggets</span>
            <span className="sm:hidden">💡</span>
            <span className="tabular-nums">({validNuggets.length})</span>
          </TabsTrigger>
          <TabsTrigger value="playbook" className="gap-1.5 text-xs sm:text-sm">
            <ListChecks aria-hidden="true" className="h-4 w-4 hidden sm:inline" />
            <span className="hidden sm:inline">Playbook</span>
            <span className="sm:hidden">📋</span>
            <span className="tabular-nums">({actionPlaybook.length})</span>
          </TabsTrigger>
          <TabsTrigger value="skipped" className="gap-1.5 text-xs sm:text-sm">
            <SkipForward aria-hidden="true" className="h-4 w-4 hidden sm:inline" />
            <span className="hidden sm:inline">Skipped</span>
            <span className="sm:hidden">⏭️</span>
            <span className="tabular-nums">({hardPartsSkipped.length})</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="misleading" className="space-y-4">
          {misleadingPoints.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No major misleading claims detected
              </CardContent>
            </Card>
          ) : (
            misleadingPoints.map((point, i) => (
              <Card key={i} className={cn(
                "border-l-4",
                point.severity === "egregious" ? "border-l-red-600" :
                point.severity === "major" ? "border-l-red-400" :
                point.severity === "moderate" ? "border-l-orange-400" :
                "border-l-yellow-400"
              )}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{point.claim}</CardTitle>
                    <span className={cn(
                      "rounded-full px-2 py-1 text-xs font-medium",
                      point.severity === "egregious" ? "bg-red-100 text-red-700" :
                      point.severity === "major" ? "bg-red-50 text-red-600" :
                      point.severity === "moderate" ? "bg-orange-50 text-orange-600" :
                      "bg-yellow-50 text-yellow-600"
                    )}>
                      {point.severity}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded bg-muted p-3">
                    <p className="text-sm italic">"{point.quote}"</p>
                    {point.timestamp && (
                      <p className="mt-1 text-xs text-muted-foreground">@ {point.timestamp}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium">Why it's misleading:</p>
                    <p className="text-sm text-muted-foreground break-words">{point.why_misleading}</p>
                  </div>
                  {point.what_would_make_it_true && (
                    <div>
                      <p className="text-sm font-medium">When it might be true:</p>
                      <p className="text-sm text-muted-foreground break-words">{point.what_would_make_it_true}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="nuggets" className="space-y-4">
          {validNuggets.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No valid nuggets extracted from this video
              </CardContent>
            </Card>
          ) : (
            validNuggets.map((nugget, i) => (
              <Card key={i} className="border-l-4 border-l-green-500">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{nugget.insight}</CardTitle>
                    <span className="text-sm text-muted-foreground">
                      {Math.round(nugget.confidence * 100)}% confidence
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded bg-muted p-3">
                    <p className="text-sm italic">"{nugget.quote}"</p>
                    {nugget.timestamp && (
                      <p className="mt-1 text-xs text-muted-foreground">@ {nugget.timestamp}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium">When this works:</p>
                    <p className="text-sm text-muted-foreground break-words">{nugget.conditions_when_true}</p>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="playbook" className="space-y-4">
          {actionPlaybook.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No actionable playbook generated
              </CardContent>
            </Card>
          ) : (
            <>
              {actionPlaybook.map((step) => (
                <Card key={step.step_number}>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                        {step.step_number}
                      </span>
                      <CardTitle className="text-base">{step.action}</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm break-words">{step.details}</p>
                    <div className="flex flex-wrap gap-4 text-sm">
                      {step.time_estimate && (
                        <span className="text-muted-foreground">
                          <strong>Time:</strong> {step.time_estimate}
                        </span>
                      )}
                      {step.cost_estimate && (
                        <span className="text-muted-foreground">
                          <strong>Cost:</strong> {step.cost_estimate}
                        </span>
                      )}
                    </div>
                    {step.tools_needed.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {step.tools_needed.map((tool, i) => (
                          <span key={i} className="rounded bg-muted px-2 py-1 text-xs">
                            {tool}
                          </span>
                        ))}
                      </div>
                    )}
                    {step.failure_modes.length > 0 && (
                      <div className="rounded border border-orange-200 bg-orange-50 p-3">
                        <p className="text-xs font-medium text-orange-700">Watch out for:</p>
                        <ul className="mt-1 list-inside list-disc text-xs text-orange-600">
                          {step.failure_modes.map((mode, i) => (
                            <li key={i}>{mode}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}

              {checklists.length > 0 && (
                <div className="mt-6 space-y-4">
                  <h3 className="text-lg font-semibold">Checklists</h3>
                  {checklists.map((checklist, i) => (
                    <Card key={i}>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base">{checklist.title}</CardTitle>
                        <CardDescription>{checklist.context}</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <ul className="space-y-2">
                          {checklist.items.map((item, j) => (
                            <li key={j} className="text-sm">
                              <label className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  id={`checklist-${i}-item-${j}`}
                                  className="h-4 w-4 rounded border-gray-300"
                                />
                                <span>{item.replace(/^\[[ x]?\]\s*/, "")}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="skipped" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Hard Parts They Didn't Mention</CardTitle>
              <CardDescription>
                Important considerations the creator conveniently skipped
              </CardDescription>
            </CardHeader>
            <CardContent>
              {hardPartsSkipped.length === 0 ? (
                <p className="text-muted-foreground">None identified</p>
              ) : (
                <ul className="space-y-2">
                  {hardPartsSkipped.map((part, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <svg aria-hidden="true"
                        className="mt-1 h-4 w-4 shrink-0 text-orange-500"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                        />
                      </svg>
                      <span className="text-sm">{part}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {whatToIgnore.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">What to Ignore</CardTitle>
                <CardDescription>Advice from the video that should be skipped</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {whatToIgnore.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <svg aria-hidden="true"
                        className="mt-1 h-4 w-4 shrink-0 text-red-500"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                      <span className="text-sm">{item}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
