"use client";

import { useQueryState, parseAsStringEnum } from "nuqs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { cn, getScoreColor, getScoreBgColor, getScoreIndicatorColor } from "@/lib/utils";
import type { Doc } from "@/convex/_generated/dataModel";
import {
  AlertTriangle,
  Lightbulb,
  ListChecks,
  SkipForward,
  ShieldCheck,
  Coins,
  FileJson,
  FileText,
  GraduationCap,
} from "lucide-react";
import { formatCost, formatTokens } from "@/lib/pricing";
import { Button } from "@/components/ui/button";
import { exportToMarkdown, exportToJson, exportToAnki } from "@/lib/export";
import { parseJsonArray, parseJsonObject } from "@/convex/domain/json";
import {
  clampScore,
  getDeceptionDescription,
  getSubstanceDescription,
  getNoveltyDescription,
  getRigorDescription,
} from "@/convex/domain/scoring";
import type {
  MisleadingPoint,
  ValidNugget,
  PlaybookStep,
  Checklist,
  VerifierCorrections,
} from "@/convex/domain/constants";

const sectionParser = parseAsStringEnum([
  "misleading",
  "nuggets",
  "playbook",
  "skipped",
  "fairness",
] as const).withDefault("misleading");

interface AnalysisResultsProps {
  video: Doc<"videos">;
  analysis: Doc<"analyses">;
}

function downloadExport(
  format: "markdown" | "json" | "anki",
  content: string,
  title: string
): void {
  const extensions = { markdown: "md", json: "json", anki: "txt" };
  const mimeTypes = {
    markdown: "text/markdown",
    json: "application/json",
    anki: "text/plain",
  };

  const blob = new Blob([content], { type: mimeTypes[format] });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = `griftfilter-${slugify(title)}.${extensions[format]}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function AnalysisResults({ video, analysis }: AnalysisResultsProps) {
  const [activeSection, setActiveSection] = useQueryState("section", sectionParser);

  const misleadingPoints = parseJsonArray<unknown>(analysis.misleadingPoints).filter(
    (item): item is MisleadingPoint => isPlainObject(item)
  );
  const validNuggets = parseJsonArray<unknown>(analysis.validNuggetsRaw).filter(
    (item): item is ValidNugget => isPlainObject(item)
  );
  const hardPartsSkipped = parseJsonArray<unknown>(analysis.hardPartsSkipped)
    .filter((item) => item !== null && item !== undefined)
    .map((item) => String(item));
  const actionPlaybook = parseJsonArray<unknown>(analysis.actionPlaybook).filter(
    (item): item is PlaybookStep => isPlainObject(item)
  );
  const checklists = parseJsonArray<unknown>(analysis.checklists).filter(
    (item): item is Checklist => isPlainObject(item)
  );
  const whatToIgnore = parseJsonArray<unknown>(analysis.whatToIgnore)
    .filter((item) => item !== null && item !== undefined)
    .map((item) => String(item));
  const rawVerifierCorrections = parseJsonObject<VerifierCorrections & Record<string, unknown>>(
    analysis.verifierCorrections,
    {}
  );
  const criticCorrections = Array.isArray(rawVerifierCorrections.critic_corrections)
    ? rawVerifierCorrections.critic_corrections.filter((item) => isPlainObject(item))
    : [];
  const extractorCorrections = Array.isArray(rawVerifierCorrections.extractor_corrections)
    ? rawVerifierCorrections.extractor_corrections.filter((item) => isPlainObject(item))
    : [];
  const missedContext = Array.isArray(rawVerifierCorrections.missed_context)
    ? rawVerifierCorrections.missed_context.filter((item) => isPlainObject(item))
    : [];

  const deceptionScore = clampScore(analysis.deceptionScore);
  const substanceScore = clampScore(analysis.substanceScore);
  const noveltyScore =
    analysis.noveltyScore !== undefined ? clampScore(analysis.noveltyScore) : undefined;
  const rigorScore =
    analysis.rigorScore !== undefined ? clampScore(analysis.rigorScore) : undefined;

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
              indicatorClassName={getScoreIndicatorColor(deceptionScore, "deception")}
            />
            <p className="text-sm text-muted-foreground">
              {getDeceptionDescription(deceptionScore)}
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
              indicatorClassName={getScoreIndicatorColor(substanceScore, "substance")}
            />
            <p className="text-sm text-muted-foreground">
              {getSubstanceDescription(substanceScore)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Secondary Scores (Novelty & Rigor) - only shown if available */}
      {(noveltyScore !== undefined || rigorScore !== undefined) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {noveltyScore !== undefined && (
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Novelty Score</CardDescription>
                <div className="flex items-end gap-2">
                  <CardTitle className={cn("text-3xl", getScoreColor(noveltyScore, "substance"))}>
                    {noveltyScore}
                  </CardTitle>
                  <span className="mb-1 text-muted-foreground">/100</span>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  {getNoveltyDescription(noveltyScore)}
                </p>
              </CardContent>
            </Card>
          )}
          {rigorScore !== undefined && (
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Rigor Score</CardDescription>
                <div className="flex items-end gap-2">
                  <CardTitle className={cn("text-3xl", getScoreColor(rigorScore, "substance"))}>
                    {rigorScore}
                  </CardTitle>
                  <span className="mb-1 text-muted-foreground">/100</span>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">{getRigorDescription(rigorScore)}</p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Stats and Export Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {(analysis.totalTokensUsed || analysis.totalCost) && (
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <Coins className="h-4 w-4" aria-hidden="true" />
            {analysis.totalCost !== undefined && analysis.totalCost !== null && (
              <span>Cost: {formatCost(analysis.totalCost)}</span>
            )}
            {analysis.totalTokensUsed !== undefined && analysis.totalTokensUsed !== null && (
              <span>Tokens: {formatTokens(analysis.totalTokensUsed)}</span>
            )}
            {analysis.modelsUsed && (
              <span className="hidden sm:inline">
                Models:{" "}
                {(() => {
                  const models = parseJsonArray<string>(analysis.modelsUsed);
                  return models.length > 0 ? models.join(", ") : analysis.modelsUsed;
                })()}
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 ml-auto">
          <span className="text-xs text-muted-foreground hidden sm:inline">Export:</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadExport("markdown", exportToMarkdown({ video, analysis }), video.title)
            }
            title="Export as Markdown"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline ml-1">.md</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadExport("json", exportToJson({ video, analysis }), video.title)}
            title="Export as JSON"
          >
            <FileJson className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline ml-1">.json</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadExport("anki", exportToAnki({ video, analysis }), video.title)}
            title="Export for Anki (flashcards)"
          >
            <GraduationCap className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline ml-1">Anki</span>
          </Button>
        </div>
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
              <p className="text-sm font-medium text-muted-foreground">
                Fair Take (Verifier Adjusted)
              </p>
              <p className="mt-1 break-words">{analysis.fairTake}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detailed Analysis */}
      <Tabs
        value={activeSection}
        onValueChange={(v) => setActiveSection(v as typeof activeSection)}
        className="w-full"
      >
        <TabsList className="grid w-full grid-cols-5">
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
          <TabsTrigger value="fairness" className="gap-1.5 text-xs sm:text-sm">
            <ShieldCheck aria-hidden="true" className="h-4 w-4 hidden sm:inline" />
            <span className="hidden sm:inline">Fairness</span>
            <span className="sm:hidden">✓</span>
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
              <Card
                key={i}
                className={cn(
                  "border-l-4",
                  point.severity === "egregious"
                    ? "border-l-red-600"
                    : point.severity === "major"
                      ? "border-l-red-400"
                      : point.severity === "moderate"
                        ? "border-l-orange-400"
                        : "border-l-yellow-400"
                )}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{point.claim}</CardTitle>
                    <span
                      className={cn(
                        "rounded-full px-2 py-1 text-xs font-medium",
                        point.severity === "egregious"
                          ? "bg-red-100 text-red-700"
                          : point.severity === "major"
                            ? "bg-red-50 text-red-600"
                            : point.severity === "moderate"
                              ? "bg-orange-50 text-orange-600"
                              : "bg-yellow-50 text-yellow-600"
                      )}
                    >
                      {point.severity}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded bg-muted p-3">
                    <p className="text-sm italic">&ldquo;{point.quote}&rdquo;</p>
                    {point.timestamp && (
                      <p className="mt-1 text-xs text-muted-foreground">@ {point.timestamp}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium">Why it&apos;s misleading:</p>
                    <p className="text-sm text-muted-foreground break-words">
                      {point.why_misleading}
                    </p>
                  </div>
                  {point.what_would_make_it_true && (
                    <div>
                      <p className="text-sm font-medium">When it might be true:</p>
                      <p className="text-sm text-muted-foreground break-words">
                        {point.what_would_make_it_true}
                      </p>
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
                    <p className="text-sm italic">&ldquo;{nugget.quote}&rdquo;</p>
                    {nugget.timestamp && (
                      <p className="mt-1 text-xs text-muted-foreground">@ {nugget.timestamp}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium">When this works:</p>
                    <p className="text-sm text-muted-foreground break-words">
                      {nugget.conditions_when_true}
                    </p>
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
                    {Array.isArray(step.tools_needed) && step.tools_needed.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {step.tools_needed.map((tool, i) => (
                          <span key={i} className="rounded bg-muted px-2 py-1 text-xs">
                            {tool}
                          </span>
                        ))}
                      </div>
                    )}
                    {Array.isArray(step.failure_modes) && step.failure_modes.length > 0 && (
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
                            {(Array.isArray(checklist.items) ? checklist.items : []).map((item, j) => (
                              <li key={j} className="text-sm">
                                <label className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    id={`checklist-${i}-item-${j}`}
                                    className="h-4 w-4 rounded border-gray-300"
                                  />
                                  <span>
                                    {typeof item === "string"
                                      ? item.replace(/^\[[ x]?\]\s*/, "")
                                      : String(item ?? "")}
                                  </span>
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
              <CardTitle className="text-base">Hard Parts They Didn&apos;t Mention</CardTitle>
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
                      <svg
                        aria-hidden="true"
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
                      <svg
                        aria-hidden="true"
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

        <TabsContent value="fairness" className="space-y-4">
          {analysis.fairTake && (
            <Card className="border-l-4 border-l-blue-500">
              <CardHeader>
                <CardTitle className="text-base">Balanced Assessment</CardTitle>
                <CardDescription>
                  Verifier-adjusted summary for public consumption
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm break-words">{analysis.fairTake}</p>
              </CardContent>
            </Card>
          )}

          {criticCorrections.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Critic Corrections</CardTitle>
                  <CardDescription>
                    Places where the initial harsh assessment needed adjustment
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {criticCorrections.map((correction, i) => (
                    <div
                      key={i}
                      className={cn(
                        "rounded-lg border p-4",
                        correction.severity === "major"
                          ? "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950"
                          : correction.severity === "moderate"
                            ? "border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950"
                            : "border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950"
                      )}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-sm font-medium">Original Claim</p>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            correction.severity === "major"
                              ? "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300"
                              : correction.severity === "moderate"
                                ? "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300"
                                : "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300"
                          )}
                        >
                          {correction.severity}
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground italic mb-3">
                        &ldquo;{correction.original_claim}&rdquo;
                      </p>
                      <p className="text-sm font-medium">Issue</p>
                      <p className="text-sm text-muted-foreground mb-3">{correction.issue}</p>
                      <p className="text-sm font-medium text-green-600 dark:text-green-400">
                        Correction
                      </p>
                      <p className="text-sm">{correction.correction}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

          {extractorCorrections.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Extractor Corrections</CardTitle>
                  <CardDescription>Adjustments to the extracted actionable content</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {extractorCorrections.map((correction, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950 p-4"
                    >
                      <p className="text-sm font-medium">Original Item</p>
                      <p className="text-sm text-muted-foreground italic mb-3">
                        &ldquo;{correction.original_item}&rdquo;
                      </p>
                      <p className="text-sm font-medium">Issue</p>
                      <p className="text-sm text-muted-foreground mb-3">{correction.issue}</p>
                      <p className="text-sm font-medium text-green-600 dark:text-green-400">
                        Correction
                      </p>
                      <p className="text-sm">{correction.correction}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

          {missedContext.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Missed Context</CardTitle>
                <CardDescription>
                  Important nuances the initial analysis overlooked
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {missedContext.map((context, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-purple-200 bg-purple-50 dark:border-purple-900 dark:bg-purple-950 p-4"
                  >
                    <p className="text-sm font-medium">Context</p>
                    <p className="text-sm mb-3">{context.context}</p>
                    <p className="text-sm font-medium">Impact on Assessment</p>
                    <p className="text-sm text-muted-foreground mb-3">{context.impact}</p>
                    <p className="text-xs text-muted-foreground">Source: {context.source}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {!analysis.fairTake &&
            criticCorrections.length === 0 &&
            extractorCorrections.length === 0 &&
            missedContext.length === 0 && (
              <Card>
                <CardContent className="py-8 text-center">
                  <ShieldCheck className="h-12 w-12 mx-auto text-green-500 mb-4" />
                  <p className="font-medium">Verification Passed</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    The initial analysis was accurate and fair. No corrections needed.
                  </p>
                </CardContent>
              </Card>
            )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
