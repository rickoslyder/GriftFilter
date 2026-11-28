import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  extractYouTubeId,
  formatDuration,
  formatNumber,
  getScoreColor,
  getScoreBgColor,
} from "../lib/utils";
import {
  calculateModelCost,
  calculateTotalCost,
  formatCost,
  formatTokens,
} from "../lib/pricing";
import { exportToMarkdown, exportToJson, exportToAnki } from "../lib/export";
import { TIER_LIMITS, getTierPriority, tierHasFeature } from "../convex/users";
import type { Doc, Id } from "../convex/_generated/dataModel";

describe("Characterization: lib/utils", () => {
  it("extracts YouTube IDs across supported URL formats and direct 11-char IDs", () => {
    assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://youtu.be/dQw4w9WgXcQ?t=42"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://youtube.com/v/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeId("https://vimeo.com/123456"), null);
    assert.equal(extractYouTubeId("not-a-url"), null);
    assert.equal(extractYouTubeId(""), null);
  });

  it("formats durations and numbers accurately", () => {
    assert.equal(formatDuration(0), "0:00");
    assert.equal(formatDuration(65), "1:05");
    assert.equal(formatDuration(3661), "1:01:01");
    assert.equal(formatNumber(999), "999");
    assert.equal(formatNumber(1500), "1.5K");
    assert.equal(formatNumber(2_500_000), "2.5M");
  });

  it("maps deception & substance score boundaries to exact Tailwind classes", () => {
    // Deception boundaries: >=70 red, 40-69 orange, <40 green
    assert.equal(getScoreColor(100, "deception"), "text-red-500");
    assert.equal(getScoreColor(70, "deception"), "text-red-500");
    assert.equal(getScoreColor(69, "deception"), "text-orange-500");
    assert.equal(getScoreColor(40, "deception"), "text-orange-500");
    assert.equal(getScoreColor(39, "deception"), "text-green-500");
    assert.equal(getScoreColor(0, "deception"), "text-green-500");

    assert.equal(getScoreBgColor(70, "deception"), "bg-red-500/10");
    assert.equal(getScoreBgColor(40, "deception"), "bg-orange-500/10");
    assert.equal(getScoreBgColor(39, "deception"), "bg-green-500/10");

    // Substance boundaries: >=70 green, 40-69 yellow, <40 red
    assert.equal(getScoreColor(70, "substance"), "text-green-500");
    assert.equal(getScoreColor(69, "substance"), "text-yellow-500");
    assert.equal(getScoreColor(40, "substance"), "text-yellow-500");
    assert.equal(getScoreColor(39, "substance"), "text-red-500");

    assert.equal(getScoreBgColor(70, "substance"), "bg-green-500/10");
    assert.equal(getScoreBgColor(40, "substance"), "bg-yellow-500/10");
    assert.equal(getScoreBgColor(39, "substance"), "bg-red-500/10");
  });
});

describe("Characterization: lib/pricing", () => {
  it("calculates single and aggregated model costs and formats display strings", () => {
    const opusCost = calculateModelCost({ model: "opus", inputTokens: 1_000_000, outputTokens: 1_000_000 });
    assert.equal(opusCost, 90);
    const sonnetCost = calculateModelCost({ model: "sonnet", inputTokens: 100_000, outputTokens: 20_000 });
    assert.ok(Math.abs(sonnetCost - 0.6) < 1e-9);
    assert.equal(calculateModelCost({ model: "unknown-model", inputTokens: 1000, outputTokens: 1000 }), 0);

    const total = calculateTotalCost([
      { model: "haiku", inputTokens: 1_000_000, outputTokens: 0 },
      { model: "sonnet", inputTokens: 0, outputTokens: 1_000_000 },
    ]);
    assert.ok(Math.abs(total - 15.25) < 1e-9);

    assert.equal(formatCost(0.005), "$0.50c");
    assert.equal(formatCost(0.75), "$0.75");
    assert.equal(formatTokens(500), "500");
    assert.equal(formatTokens(18_500), "18.5K");
    assert.equal(formatTokens(1_250_000), "1.3M");
  });
});

describe("Characterization: lib/export", () => {
  const sampleVideo = {
    _id: "vid_1" as Id<"videos">,
    _creationTime: 1700000000000,
    ytVideoId: "dQw4w9WgXcQ",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    title: "Test Guru Video",
    channelName: "Guru Channel",
    duration: 610,
    hasTimestamps: true,
    status: "completed" as const,
    isPublic: true,
    createdAt: 1700000000000,
    analyzedAt: 1700000010000,
  } satisfies Doc<"videos">;

  const sampleAnalysis = {
    _id: "ana_1" as Id<"analyses">,
    _creationTime: 1700000010000,
    videoId: "vid_1" as Id<"videos">,
    overallTake: "Mostly hype with one solid insight.",
    fairTake: "Useful framework if you skip the income claims.",
    misleadingPoints: JSON.stringify([
      {
        claim: "Make $10k in 7 days",
        quote: "Anyone can do this in a week",
        timestamp: "1:20",
        why_misleading: "Ignores existing audience",
        severity: "major",
      },
    ]),
    validNuggetsRaw: JSON.stringify([
      {
        insight: "Batch record 4 videos on Sunday",
        quote: "Record four in one sitting",
        conditions_when_true: "When scripting is done beforehand",
        confidence: 0.85,
      },
    ]),
    hardPartsSkipped: JSON.stringify(["Editing takes 6 hours per video"]),
    deceptionScore: 72,
    substanceScore: 48,
    noveltyScore: 35,
    rigorScore: 20,
    actionPlaybook: JSON.stringify([
      {
        step_number: 1,
        action: "Draft scripts Friday",
        details: "Write 4 bullet outlines\twith hooks\nKeep under 1 page",
        tools_needed: ["Notion"],
        time_estimate: "2 hours",
        failure_modes: ["Perfectionism"],
      },
    ]),
    createdAt: 1700000010000,
    completedAt: 1700000010000,
  } satisfies Doc<"analyses">;

  it("exports Markdown, JSON, and Anki TSV with escaping and malformed-JSON fallback", () => {
    const md = exportToMarkdown({ video: sampleVideo, analysis: sampleAnalysis });
    assert.match(md, /# GriftFilter Analysis: Test Guru Video/);
    assert.match(md, /\| Deception \| 72\/100 \|/);
    assert.match(md, /## Misleading Claims/);
    assert.match(md, /## Valid Nuggets/);
    assert.match(md, /## Action Playbook/);

    const json = JSON.parse(exportToJson({ video: sampleVideo, analysis: sampleAnalysis }));
    assert.equal(json.scores.deception, 72);
    assert.equal(json.scores.substance, 48);
    assert.equal(json.misleadingPoints.length, 1);
    assert.equal(json.validNuggets.length, 1);

    const anki = exportToAnki({ video: sampleVideo, analysis: sampleAnalysis });
    assert.match(anki, /Batch record 4 videos on Sunday\t/);
    assert.match(anki, /How to: Draft scripts Friday\t/);
    assert.ok(!anki.split("\n").some((line) => !line.startsWith("#") && line.split("\t").length > 3));

    const brokenAnalysis = {
      ...sampleAnalysis,
      misleadingPoints: "{broken json",
      validNuggetsRaw: "not-json",
      actionPlaybook: "[",
    };
    const safeJson = JSON.parse(exportToJson({ video: sampleVideo, analysis: brokenAnalysis }));
    assert.deepEqual(safeJson.misleadingPoints, []);
    assert.deepEqual(safeJson.validNuggets, []);
    assert.deepEqual(safeJson.actionPlaybook, []);
  });
});

describe("Characterization: convex/users tier helpers", () => {
  it("preserves tier priority ordering and feature flags", () => {
    assert.equal(getTierPriority("free"), 0);
    assert.equal(getTierPriority("pro"), 1);
    assert.equal(getTierPriority("power"), 2);
    assert.equal(getTierPriority("team"), 3);

    assert.equal(tierHasFeature("free", "channel_jobs"), false);
    assert.equal(tierHasFeature("free", "priority_queue"), false);
    assert.equal(tierHasFeature("pro", "channel_jobs"), true);
    assert.equal(tierHasFeature("pro", "priority_queue"), true);
    assert.equal(TIER_LIMITS.team.videosPerMonth, Infinity);
  });
});
