// Pure, zero-I/O scoring, classification, verdict matrix, and channel aggregation core.

import {
  SCORE_MIN,
  SCORE_MAX,
  SCORE_HIGH_THRESHOLD,
  SCORE_MEDIUM_THRESHOLD,
  TRUST_HIGH_MAX_DECEPTION,
  TRUST_MEDIUM_MAX_DECEPTION,
  TREND_DELTA_THRESHOLD,
  type ScoreBand,
  type DeceptionTier,
  type TrustRating,
  type ContentVerdict,
  type SubstanceTrend,
  type NuggetCategory,
} from "./constants";

/**
 * Clamp and round any numeric score into the canonical integer range [0, 100].
 * Non-finite, NaN, null, or undefined inputs safely default to 0.
 */
export function clampScore(score: number | undefined | null): number {
  if (score === undefined || score === null || !Number.isFinite(score)) {
    return SCORE_MIN;
  }
  return Math.max(SCORE_MIN, Math.min(SCORE_MAX, Math.round(score)));
}

/**
 * Clamp a floating-point ratio or confidence value into [0, 1].
 */
export function clampUnitInterval(
  value: number | undefined | null,
  fallback = 0.5
): number {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Map a 0-100 score into its canonical 3-level band.
 * low: 0..39, medium: 40..69, high: 70..100
 */
export function classifyScoreBand(score: number): ScoreBand {
  const clamped = clampScore(score);
  if (clamped >= SCORE_HIGH_THRESHOLD) return "high";
  if (clamped >= SCORE_MEDIUM_THRESHOLD) return "medium";
  return "low";
}

/**
 * Map a 0-100 deception score into its 6-band calibration tier.
 */
export function classifyDeceptionTier(score: number): DeceptionTier {
  const clamped = clampScore(score);
  if (clamped >= 90) return "pure_grift";
  if (clamped >= 70) return "heavy_grift";
  if (clamped >= 50) return "marketing_heavy";
  if (clamped >= 30) return "moderately_promotional";
  if (clamped >= 10) return "mostly_legitimate";
  return "genuinely_educational";
}

/**
 * Map an average channel deception score into a trust rating.
 * high: <= 30, medium: 31..60, low: > 60
 */
export function classifyTrustRating(avgDeceptionScore: number): TrustRating {
  const clamped = clampScore(avgDeceptionScore);
  if (clamped <= TRUST_HIGH_MAX_DECEPTION) return "high";
  if (clamped <= TRUST_MEDIUM_MAX_DECEPTION) return "medium";
  return "low";
}

export function formatTrustRatingLabel(rating: TrustRating): string {
  switch (rating) {
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
  }
}

/**
 * Canonical 3x3 verdict decision matrix: (deceptionBand, substanceBand) -> ContentVerdict.
 * Exported verbatim to Lean 4 for exhaustiveness & monotonicity verification.
 */
export interface ContentVerdictEntry {
  readonly deceptionBand: ScoreBand;
  readonly substanceBand: ScoreBand;
  readonly verdict: ContentVerdict;
  readonly summary: string;
}

export const CONTENT_VERDICT_MATRIX: readonly ContentVerdictEntry[] = [
  {
    deceptionBand: "low",
    substanceBand: "high",
    verdict: "gem",
    summary: "Rare educational gem: low deception and high actionable substance.",
  },
  {
    deceptionBand: "low",
    substanceBand: "medium",
    verdict: "solid_value",
    summary: "Honest content with moderate practical value.",
  },
  {
    deceptionBand: "low",
    substanceBand: "low",
    verdict: "honest_lightweight",
    summary: "Not deceptive, but light on actionable depth.",
  },
  {
    deceptionBand: "medium",
    substanceBand: "high",
    verdict: "valuable_but_hyped",
    summary: "Genuine insights packaged with noticeable promotional spin.",
  },
  {
    deceptionBand: "medium",
    substanceBand: "medium",
    verdict: "mixed_promo",
    summary: "Mixed practical value wrapped in marketing framing.",
  },
  {
    deceptionBand: "medium",
    substanceBand: "low",
    verdict: "promotional_fluff",
    summary: "Mostly promotional filler with few concrete takeaways.",
  },
  {
    deceptionBand: "high",
    substanceBand: "high",
    verdict: "manipulative_nuggets",
    summary: "Valuable tactics buried inside heavy manipulation or upsells.",
  },
  {
    deceptionBand: "high",
    substanceBand: "medium",
    verdict: "heavy_grift_mixed",
    summary: "Heavy grift with only scattered useful nuggets.",
  },
  {
    deceptionBand: "high",
    substanceBand: "low",
    verdict: "pure_grift",
    summary: "Avoid: high deception and minimal genuine substance.",
  },
] as const;

export function lookupContentVerdict(
  deceptionBand: ScoreBand,
  substanceBand: ScoreBand
): ContentVerdict {
  const entry = CONTENT_VERDICT_MATRIX.find(
    (row) => row.deceptionBand === deceptionBand && row.substanceBand === substanceBand
  );
  // Total 3x3 table guaranteed by Lean 4 proof; defensive fallback for TS exhaustiveness
  return entry ? entry.verdict : "pure_grift";
}

export function classifyContentVerdict(
  deceptionScore: number,
  substanceScore: number
): ContentVerdict {
  return lookupContentVerdict(
    classifyScoreBand(deceptionScore),
    classifyScoreBand(substanceScore)
  );
}

// Canonical score UI descriptions (single source of truth for AnalysisResults)
export function getDeceptionDescription(score: number): string {
  const band = classifyScoreBand(score);
  if (band === "high") {
    return "High grift detected. Major claims are exaggerated or misleading.";
  }
  if (band === "medium") {
    return "Moderate marketing spin. Some legitimate content buried under hype.";
  }
  return "Relatively honest. Claims are mostly realistic and properly caveated.";
}

export function getSubstanceDescription(score: number): string {
  const band = classifyScoreBand(score);
  if (band === "high") {
    return "Genuinely valuable content. Multiple actionable insights.";
  }
  if (band === "medium") {
    return "Some useful takeaways, but not groundbreaking.";
  }
  return "Low substance. Mostly filler and self-promotion.";
}

export function getNoveltyDescription(score: number): string {
  const band = classifyScoreBand(score);
  if (band === "high") {
    return "Original insights not commonly found elsewhere";
  }
  if (band === "medium") {
    return "Standard advice with some personal spin";
  }
  return "Mostly rehashed content from other sources";
}

export function getRigorDescription(score: number): string {
  const band = classifyScoreBand(score);
  if (band === "high") {
    return "Claims well-supported by evidence and data";
  }
  if (band === "medium") {
    return "Mix of evidence and anecdotes";
  }
  return "Mostly assertions without supporting evidence";
}

/**
 * Deterministic keyword-based nugget categorization.
 * Preserves canonical rule precedence:
 * template -> checklist -> warning -> framework -> principle -> tool -> tactic -> other.
 */
export function categorizeNugget(insight: string): NuggetCategory {
  const lower = insight.toLowerCase();

  if (lower.includes("template") || lower.includes("script") || lower.includes("copy this")) {
    return "template";
  }
  if (lower.includes("checklist") || lower.includes("steps") || lower.includes("process")) {
    return "checklist";
  }
  if (
    lower.includes("warning") ||
    lower.includes("avoid") ||
    lower.includes("don't") ||
    lower.includes("mistake")
  ) {
    return "warning";
  }
  if (lower.includes("framework") || lower.includes("model") || lower.includes("system")) {
    return "framework";
  }
  if (
    lower.includes("principle") ||
    lower.includes("rule") ||
    lower.includes("always") ||
    lower.includes("never")
  ) {
    return "principle";
  }
  if (
    lower.includes("tool") ||
    lower.includes("software") ||
    lower.includes("app") ||
    lower.includes("use ")
  ) {
    return "tool";
  }
  if (
    lower.includes("tactic") ||
    lower.includes("strategy") ||
    lower.includes("technique") ||
    lower.includes("hack")
  ) {
    return "tactic";
  }

  return "other";
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "as", "is", "was", "are", "were", "been",
  "be", "have", "has", "had", "do", "does", "did", "will", "would",
  "could", "should", "may", "might", "must", "shall", "can", "need",
  "it", "its", "this", "that", "these", "those", "i", "you", "he",
  "she", "we", "they", "what", "which", "who", "when", "where", "why",
  "how", "all", "each", "every", "both", "few", "more", "most", "other",
  "some", "such", "no", "not", "only", "own", "same", "so", "than",
  "too", "very", "just", "your", "their", "our", "my", "his", "her",
]);

/**
 * Compute channel substance trend comparing the 3 most recent videos vs previous 1-3 videos.
 * Requires at least 4 analyzed videos.
 */
export function computeSubstanceTrend(
  substanceScoresMostRecentFirst: readonly number[]
): SubstanceTrend | undefined {
  if (substanceScoresMostRecentFirst.length < 4) {
    return undefined;
  }
  const recent = substanceScoresMostRecentFirst.slice(0, 3);
  const older = substanceScoresMostRecentFirst.slice(3, 6);
  if (older.length === 0) {
    return undefined;
  }

  const recentAvg = recent.reduce((sum, s) => sum + s, 0) / recent.length;
  const olderAvg = older.reduce((sum, s) => sum + s, 0) / older.length;
  const delta = recentAvg - olderAvg;

  if (delta > TREND_DELTA_THRESHOLD) return "improving";
  if (delta < -TREND_DELTA_THRESHOLD) return "declining";
  return "stable";
}

/**
 * Extract top repeated keywords from nugget insights with deterministic tie-breaking.
 */
export function extractTopRepeatedPhrases(
  insights: readonly string[],
  maxPhrases = 5
): string | undefined {
  if (insights.length === 0 || maxPhrases <= 0) {
    return undefined;
  }

  const wordFrequency = new Map<string, number>();

  for (const insight of insights) {
    const words = insight
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter((word) => word.length > 3 && !STOP_WORDS.has(word));

    for (const word of words) {
      wordFrequency.set(word, (wordFrequency.get(word) ?? 0) + 1);
    }
  }

  const sortedWords = Array.from(wordFrequency.entries())
    .filter(([, count]) => count > 1)
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .slice(0, maxPhrases)
    .map(([word, count]) => `${word} (${count})`);

  return sortedWords.length > 0 ? sortedWords.join(", ") : undefined;
}

export interface ChannelMetricsInput {
  readonly analysesMostRecentFirst: ReadonlyArray<{
    readonly deceptionScore: number;
    readonly substanceScore: number;
  }>;
  readonly nuggetInsights: readonly string[];
}

export interface ComputedChannelMetrics {
  readonly avgDeceptionScore: number;
  readonly avgSubstanceScore: number;
  readonly totalVideosAnalyzed: number;
  readonly substanceTrend: SubstanceTrend | undefined;
  readonly topRepeatedPhrases: string | undefined;
}

/**
 * Pure computation of aggregated channel metrics.
 */
export function computeChannelMetrics(
  input: ChannelMetricsInput
): ComputedChannelMetrics | null {
  const { analysesMostRecentFirst, nuggetInsights } = input;
  if (analysesMostRecentFirst.length === 0) {
    return null;
  }

  const totalDeception = analysesMostRecentFirst.reduce(
    (sum, a) => sum + clampScore(a.deceptionScore),
    0
  );
  const totalSubstance = analysesMostRecentFirst.reduce(
    (sum, a) => sum + clampScore(a.substanceScore),
    0
  );

  return {
    avgDeceptionScore: Math.round(totalDeception / analysesMostRecentFirst.length),
    avgSubstanceScore: Math.round(totalSubstance / analysesMostRecentFirst.length),
    totalVideosAnalyzed: analysesMostRecentFirst.length,
    substanceTrend: computeSubstanceTrend(
      analysesMostRecentFirst.map((a) => clampScore(a.substanceScore))
    ),
    topRepeatedPhrases: extractTopRepeatedPhrases(nuggetInsights),
  };
}
