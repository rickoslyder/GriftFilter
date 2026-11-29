// Pure, zero-I/O functional core for griftfilter-analysis-worker.
// Self-contained inside analysis-worker/src for standalone Docker builds;
// contract parity with convex/domain/constants.ts is enforced by scripts/check-architecture-ratchets.mjs.

export const VERIFICATION_STATUSES = [
  "passed",
  "passed_with_corrections",
  "needs_review",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const CLAIM_SEVERITIES = [
  "minor",
  "moderate",
  "major",
  "egregious",
] as const;
export type ClaimSeverity = (typeof CLAIM_SEVERITIES)[number];

export const CORRECTION_SEVERITIES = [
  "minor",
  "moderate",
  "major",
] as const;
export type CorrectionSeverity = (typeof CORRECTION_SEVERITIES)[number];

const CLAIM_SEVERITY_SET = new Set<string>(CLAIM_SEVERITIES);

export interface CriticOutput {
  overall_take: string;
  misleading_points: Array<{
    claim: string;
    quote: string;
    timestamp?: string;
    why_misleading: string;
    what_would_make_it_true: string;
    severity: ClaimSeverity;
  }>;
  valid_nuggets: Array<{
    insight: string;
    quote: string;
    timestamp?: string;
    conditions_when_true: string;
    confidence: number;
  }>;
  hard_parts_skipped: string[];
  marketing_tactics_used: Array<{
    tactic: string;
    example: string;
    effectiveness: string;
  }>;
  deception_score: number;
  substance_score: number;
  novelty_score?: number;
  rigor_score?: number;
  marketing_to_instruction_ratio: number;
  one_line_roast: string;
}

export interface ExtractorOutput {
  summary: string;
  action_playbook: Array<{
    step_number: number;
    action: string;
    details: string;
    tools_needed: string[];
    prerequisites: string[];
    time_estimate: string;
    cost_estimate: string;
    failure_modes: string[];
    source_nugget_index: number;
  }>;
  checklists: Array<{
    title: string;
    context: string;
    items: string[];
  }>;
  templates: Array<{
    title: string;
    type: string;
    template: string;
    personalization_required: string[];
    example_filled?: string;
  }>;
  key_principles: Array<{
    principle: string;
    explanation: string;
    application: string;
  }>;
  tools_mentioned: Array<{
    tool: string;
    purpose: string;
    alternatives: string[];
    pricing: string;
  }>;
  what_to_ignore: string[];
  time_to_value: {
    minimum_viable: string;
    reasonable_expectation: string;
    expert_level: string;
  };
  who_this_is_for: string[];
  who_this_is_NOT_for: string[];
}

export interface VerifierOutput {
  verification_status: VerificationStatus;
  critic_corrections: Array<{
    original_claim: string;
    issue: string;
    correction: string;
    severity: string;
  }>;
  extractor_corrections: Array<{
    original_item: string;
    issue: string;
    correction: string;
  }>;
  missed_context: Array<{
    context: string;
    impact: string;
    source: string;
  }>;
  factual_errors: Array<{
    claim: string;
    actual_fact: string;
    source: string;
  }>;
  score_adjustments: {
    original_deception_score: number;
    adjusted_deception_score: number;
    adjustment_reason: string;
    original_substance_score: number;
    adjusted_substance_score: number;
  };
  fair_take: string;
  confidence: number;
  needs_human_review: boolean;
  review_reason?: string;
}

export interface AnalysisInput {
  videoId: string;
  title: string;
  transcript: string;
  skipVerifier?: boolean;
  timeoutMs?: number;
}

export interface AnalysisResult {
  criticOutput: CriticOutput;
  extractorOutput: ExtractorOutput | null;
  verifierOutput: VerifierOutput | null;
  finalDeceptionScore: number;
  finalSubstanceScore: number;
  finalNoveltyScore?: number;
  finalRigorScore?: number;
}

// ============================================================================
// SCORE & RATIO NORMALIZATION
// ============================================================================

export function clampScore(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampUnitInterval(value: unknown, fallback = 0.5): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function normalizeClaimSeverity(value: unknown): ClaimSeverity {
  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (CLAIM_SEVERITY_SET.has(lower)) {
      return lower as ClaimSeverity;
    }
  }
  return "minor";
}

// ============================================================================
// STRING-AWARE BALANCED JSON EXTRACTION
// ============================================================================

/**
 * Find the first balanced top-level JSON object substring while respecting JSON
 * string literals and escape sequences (so `{` or `}` inside quoted strings never break depth).
 */
export function findBalancedJsonObject(text: string): string | null {
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      if (depth > 0) {
        inString = true;
      }
      continue;
    }

    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          return text.substring(start, i + 1);
        }
      }
    }
  }

  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Extract and parse a JSON object from agent output (markdown fenced blocks or balanced object).
 * Requires parsed results to be non-null, non-array plain objects; otherwise continues scanning.
 */
export function extractJson<T>(text: string, agentName: string): T {
  if (!text || text.trim().length === 0) {
    throw new Error(`${agentName} returned empty output`);
  }

  for (const codeBlockMatch of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) {
    try {
      const parsed: unknown = JSON.parse(codeBlockMatch[1].trim());
      if (isRecord(parsed)) {
        return parsed as T;
      }
    } catch {
      // Continue scanning subsequent fences or balanced object candidates
    }
  }

  // Try balanced JSON objects starting at each `{` until one parses cleanly as a plain object
  let searchOffset = 0;
  while (searchOffset < text.length) {
    const nextBrace = text.indexOf("{", searchOffset);
    if (nextBrace === -1) break;
    const candidate = findBalancedJsonObject(text.slice(nextBrace));
    if (candidate) {
      try {
        const parsed: unknown = JSON.parse(candidate);
        if (isRecord(parsed)) {
          return parsed as T;
        }
      } catch {
        // Advance past this brace and continue scanning
      }
    }
    searchOffset = nextBrace + 1;
  }

  throw new Error(
    `${agentName} did not produce valid JSON output. Preview: ${text.substring(0, 200)}`
  );
}

// ============================================================================
// OUTPUT COERCION & FALLBACK PARSING
// ============================================================================

export function coerceCriticOutput(raw: Record<string, unknown>): CriticOutput {
  const assessment = isRecord(raw.overall_assessment)
    ? raw.overall_assessment
    : isRecord(raw.assessment)
      ? raw.assessment
      : {};
  const redFlags = isRecord(raw.red_flags)
    ? raw.red_flags
    : isRecord(raw.redFlags)
      ? raw.redFlags
      : {};
  const greenFlags = isRecord(raw.green_flags)
    ? raw.green_flags
    : isRecord(raw.greenFlags)
      ? raw.greenFlags
      : {};
  const detailedAnalysis = isRecord(raw.detailed_analysis) ? raw.detailed_analysis : {};

  const extractDeceptionScore = (): number => {
    if (typeof raw.deception_score === "number" && Number.isFinite(raw.deception_score)) {
      return clampScore(raw.deception_score);
    }
    if (typeof raw.grift_score === "number" && Number.isFinite(raw.grift_score)) {
      return clampScore(raw.grift_score);
    }
    if (typeof assessment.grift_score === "number" && Number.isFinite(assessment.grift_score)) {
      return clampScore(assessment.grift_score);
    }
    if (
      typeof assessment.deception_score === "number" &&
      Number.isFinite(assessment.deception_score)
    ) {
      return clampScore(assessment.deception_score);
    }
    if (typeof redFlags === "object" && redFlags !== null) {
      const flagValues = Object.values(redFlags).filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v)
      );
      if (flagValues.length > 0) {
        const avgFlag = flagValues.reduce((a, b) => a + b, 0) / flagValues.length;
        return clampScore(avgFlag * 10);
      }
    }
    return 0;
  };

  const extractSubstanceScore = (): number => {
    if (typeof raw.substance_score === "number" && Number.isFinite(raw.substance_score)) {
      return clampScore(raw.substance_score);
    }
    if (typeof raw.quality_score === "number" && Number.isFinite(raw.quality_score)) {
      return clampScore(raw.quality_score);
    }
    if (
      typeof assessment.substance_score === "number" &&
      Number.isFinite(assessment.substance_score)
    ) {
      return clampScore(assessment.substance_score);
    }
    if (
      typeof assessment.quality_score === "number" &&
      Number.isFinite(assessment.quality_score)
    ) {
      return clampScore(assessment.quality_score);
    }

    const griftScore =
      typeof assessment.grift_score === "number" && Number.isFinite(assessment.grift_score)
        ? assessment.grift_score
        : 50;
    if (griftScore < 30) {
      if (typeof assessment.confidence === "number" && Number.isFinite(assessment.confidence)) {
        return clampScore(50 + assessment.confidence * 5);
      }
      const confidenceStr = String(assessment.confidence || "").toLowerCase();
      if (confidenceStr === "high" || confidenceStr === "very high") return 85;
      if (confidenceStr === "medium") return 70;
      if (confidenceStr === "low") return 55;
      return 75;
    }

    if (typeof greenFlags === "object" && greenFlags !== null) {
      const flagValues = Object.values(greenFlags).filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v)
      );
      if (flagValues.length > 0) {
        const avgFlag = flagValues.reduce((a, b) => a + b, 0) / flagValues.length;
        return clampScore(avgFlag * 10);
      }
    }

    const nuggets = Array.isArray(raw.valid_nuggets)
      ? raw.valid_nuggets.filter(isRecord)
      : Array.isArray(raw.insights)
        ? raw.insights.filter(isRecord)
        : [];
    if (nuggets.length > 0) {
      return Math.min(90, 40 + nuggets.length * 10);
    }

    const category = String(assessment.category || raw.category || "").toLowerCase();
    if (
      category.includes("educational") ||
      category.includes("valuable") ||
      category.includes("substantive")
    ) {
      return 70;
    }

    return 50;
  };

  const extractOverallTake = (): string => {
    if (raw.overall_take) return String(raw.overall_take);
    if (assessment.quick_verdict) return String(assessment.quick_verdict);
    if (assessment.one_sentence_summary) return String(assessment.one_sentence_summary);
    if (assessment.key_reason) return String(assessment.key_reason);
    if (assessment.key_reasoning) return String(assessment.key_reasoning);
    if (assessment.summary) return String(assessment.summary);
    if (raw.summary) return String(raw.summary);
    if (raw.verdict) return String(raw.verdict);
    return "No assessment provided";
  };

  const extractValidNuggets = (): CriticOutput["valid_nuggets"] => {
    if (Array.isArray(raw.valid_nuggets) && raw.valid_nuggets.length > 0) {
      return raw.valid_nuggets.filter(isRecord).map((n) => ({
        insight: String(n.insight || ""),
        quote: String(n.quote || ""),
        timestamp: typeof n.timestamp === "string" ? n.timestamp : undefined,
        conditions_when_true: String(n.conditions_when_true || ""),
        confidence: clampUnitInterval(n.confidence, 0.7),
      }));
    }
    if (Array.isArray(raw.insights) && raw.insights.length > 0) {
      return raw.insights.filter(isRecord).map((n) => ({
        insight: String(n.insight || ""),
        quote: String(n.quote || ""),
        timestamp: typeof n.timestamp === "string" ? n.timestamp : undefined,
        conditions_when_true: String(n.conditions_when_true || ""),
        confidence: clampUnitInterval(n.confidence, 0.7),
      }));
    }
    if (Array.isArray(detailedAnalysis.valid_nuggets)) {
      return detailedAnalysis.valid_nuggets.filter(isRecord).map((n) => ({
        insight: String(n.insight || ""),
        quote: String(n.quote || ""),
        timestamp: typeof n.timestamp === "string" ? n.timestamp : undefined,
        conditions_when_true: String(n.conditions_when_true || ""),
        confidence: clampUnitInterval(n.confidence, 0.7),
      }));
    }
    if (Array.isArray(detailedAnalysis.green_flags)) {
      return detailedAnalysis.green_flags.filter(isRecord).map((f) => ({
        insight: String(f.flag || f.insight || f.description || ""),
        quote: String(f.evidence || f.quote || ""),
        conditions_when_true: String(f.explanation || ""),
        confidence: clampUnitInterval(
          typeof f.severity === "number" ? f.severity / 10 : undefined,
          0.7
        ),
      }));
    }
    const credibilitySignals = isRecord(raw.credibility_signals) ? raw.credibility_signals : {};
    if (
      Array.isArray(credibilitySignals.verifiable_claims) &&
      credibilitySignals.verifiable_claims.length > 0
    ) {
      return credibilitySignals.verifiable_claims
        .filter((c): c is string | Record<string, unknown> => typeof c === "string" || isRecord(c))
        .map((c, i) => {
          if (typeof c === "string") {
            return {
              insight: c,
              quote: "",
              conditions_when_true: "Verifiable claim from content",
              confidence: 0.8,
            };
          }
          return {
            insight: String(c.claim || c.insight || c.description || `Claim ${i + 1}`),
            quote: String(c.quote || c.evidence || c.source || ""),
            timestamp: typeof c.timestamp === "string" ? c.timestamp : undefined,
            conditions_when_true: String(
              c.context || c.conditions || "Verifiable claim from content"
            ),
            confidence: clampUnitInterval(c.confidence, 0.8),
          };
        });
    }
    return [];
  };

  const noveltyScore =
    typeof raw.novelty_score === "number" && Number.isFinite(raw.novelty_score)
      ? clampScore(raw.novelty_score)
      : undefined;
  const rigorScore =
    typeof raw.rigor_score === "number" && Number.isFinite(raw.rigor_score)
      ? clampScore(raw.rigor_score)
      : undefined;

  return {
    overall_take: extractOverallTake(),
    misleading_points: Array.isArray(raw.misleading_points)
      ? raw.misleading_points.filter(isRecord).map((c) => ({
          claim: String(c.claim || ""),
          quote: String(c.quote || ""),
          timestamp: typeof c.timestamp === "string" ? c.timestamp : undefined,
          why_misleading: String(c.why_misleading || ""),
          what_would_make_it_true: String(c.what_would_make_it_true || "N/A"),
          severity: normalizeClaimSeverity(c.severity),
        }))
      : Array.isArray(raw.key_claims)
        ? raw.key_claims.filter(isRecord).map((c) => ({
            claim: String(c.claim || ""),
            quote: String(c.quote || c.evidence || ""),
            timestamp: typeof c.timestamp === "string" ? c.timestamp : undefined,
            why_misleading: String(
              c.why_misleading || c.evidence_of_manipulation || c.analysis || ""
            ),
            what_would_make_it_true: String(c.what_would_make_it_true || "N/A"),
            severity: normalizeClaimSeverity(c.severity),
          }))
        : [],
    valid_nuggets: extractValidNuggets(),
    hard_parts_skipped: Array.isArray(raw.hard_parts_skipped)
      ? (raw.hard_parts_skipped as unknown[])
          .filter((item) => item !== null && item !== undefined)
          .map((item) => String(item))
      : [],
    marketing_tactics_used: Array.isArray(raw.marketing_tactics_used)
      ? raw.marketing_tactics_used.filter(isRecord).map((t) => ({
          tactic: String(t.tactic || ""),
          example: String(t.example || ""),
          effectiveness: String(t.effectiveness || ""),
        }))
      : Array.isArray(raw.marketing_tactics)
        ? raw.marketing_tactics.filter(isRecord).map((t) => ({
            tactic: String(t.tactic || ""),
            example: String(t.example || ""),
            effectiveness: String(t.effectiveness || ""),
          }))
        : [],
    deception_score: extractDeceptionScore(),
    substance_score: extractSubstanceScore(),
    ...(noveltyScore !== undefined ? { novelty_score: noveltyScore } : {}),
    ...(rigorScore !== undefined ? { rigor_score: rigorScore } : {}),
    marketing_to_instruction_ratio: clampUnitInterval(raw.marketing_to_instruction_ratio, 0.5),
    one_line_roast: String(
      raw.one_line_roast || assessment.quick_verdict || raw.summary || "No roast available"
    ),
  };
}

/**
 * Normalize raw verification_status string into canonical VerificationStatus.
 * Fixes bug where `"passed_with_corrections".includes("pass")` shadowed `"correction"`.
 */
export function normalizeVerificationStatus(rawStatus: unknown): VerificationStatus {
  const status = String(rawStatus ?? "passed").trim().toLowerCase();
  if (status === "passed_with_corrections" || status.includes("correction")) {
    return "passed_with_corrections";
  }
  if (status === "needs_review" || status.includes("review")) {
    return "needs_review";
  }
  if (status === "passed" || status.includes("pass")) {
    return "passed";
  }
  return "needs_review";
}

export function coerceVerifierOutput(
  raw: Record<string, unknown>,
  criticOutput: CriticOutput
): VerifierOutput {
  const mappedStatus = normalizeVerificationStatus(raw.verification_status);
  const rawAdj = isRecord(raw.score_adjustments) ? raw.score_adjustments : null;

  return {
    verification_status: mappedStatus,
    critic_corrections: Array.isArray(raw.critic_corrections)
      ? raw.critic_corrections.filter(isRecord).map((c) => ({
          original_claim: String(c.original_claim || ""),
          issue: String(c.issue || ""),
          correction: String(c.correction || ""),
          severity: String(c.severity || "minor"),
        }))
      : [],
    extractor_corrections: Array.isArray(raw.extractor_corrections)
      ? raw.extractor_corrections.filter(isRecord).map((c) => ({
          original_item: String(c.original_item || ""),
          issue: String(c.issue || ""),
          correction: String(c.correction || ""),
        }))
      : [],
    missed_context: Array.isArray(raw.missed_context)
      ? raw.missed_context.filter(isRecord).map((c) => ({
          context: String(c.context || ""),
          impact: String(c.impact || ""),
          source: String(c.source || ""),
        }))
      : [],
    factual_errors: Array.isArray(raw.factual_errors)
      ? raw.factual_errors.filter(isRecord).map((c) => ({
          claim: String(c.claim || ""),
          actual_fact: String(c.actual_fact || ""),
          source: String(c.source || ""),
        }))
      : [],
    score_adjustments: {
      original_deception_score: clampScore(
        rawAdj?.original_deception_score,
        criticOutput.deception_score
      ),
      adjusted_deception_score: clampScore(
        rawAdj?.adjusted_deception_score,
        criticOutput.deception_score
      ),
      adjustment_reason:
        typeof rawAdj?.adjustment_reason === "string" && rawAdj.adjustment_reason.length > 0
          ? rawAdj.adjustment_reason
          : "No adjustment needed",
      original_substance_score: clampScore(
        rawAdj?.original_substance_score,
        criticOutput.substance_score
      ),
      adjusted_substance_score: clampScore(
        rawAdj?.adjusted_substance_score,
        criticOutput.substance_score
      ),
    },
    fair_take: String(raw.fair_take || raw.summary || raw.analysis_summary || "Analysis verified."),
    confidence:
      typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
        ? clampUnitInterval(raw.confidence, 0.7)
        : raw.confidence === "very_high"
          ? 0.95
          : raw.confidence === "high"
            ? 0.85
            : 0.7,
    needs_human_review: Boolean(raw.needs_human_review),
    review_reason: typeof raw.review_reason === "string" ? raw.review_reason : undefined,
  };
}

export function parseMarkdownVerifier(
  text: string,
  criticOutput: CriticOutput
): VerifierOutput | null {
  if (!text.includes("**") && !text.includes("#")) return null;

  const deceptionMatch = text.match(/[Dd]eception score should be (\d+)/);
  const substanceMatch = text.match(/[Ss]ubstance score should be (\d+)/);
  const griftMatch = text.match(/[Gg]rift score should be (\d+)/);

  const adjustedDeception = deceptionMatch
    ? clampScore(parseInt(deceptionMatch[1], 10), criticOutput.deception_score)
    : griftMatch
      ? clampScore(parseInt(griftMatch[1], 10), criticOutput.deception_score)
      : criticOutput.deception_score;
  const adjustedSubstance = substanceMatch
    ? clampScore(parseInt(substanceMatch[1], 10), criticOutput.substance_score)
    : criticOutput.substance_score;

  let fairTake = "";
  const summaryMatch = text.match(/##?\s*Summary\s*\n\n?([^\n#]+)/);
  if (summaryMatch) {
    fairTake = summaryMatch[1].replace(/\*\*/g, "").trim();
  } else {
    const paragraphs = text.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    if (paragraphs.length > 0) {
      fairTake = paragraphs[0].replace(/\*\*/g, "").trim();
    }
  }

  const hasCorrections =
    adjustedDeception !== criticOutput.deception_score ||
    adjustedSubstance !== criticOutput.substance_score;

  return {
    verification_status: hasCorrections ? "passed_with_corrections" : "passed",
    critic_corrections: [],
    extractor_corrections: [],
    missed_context: [],
    factual_errors: [],
    score_adjustments: {
      original_deception_score: criticOutput.deception_score,
      adjusted_deception_score: adjustedDeception,
      adjustment_reason: hasCorrections
        ? "Verifier suggested score adjustments"
        : "No adjustment needed",
      original_substance_score: criticOutput.substance_score,
      adjusted_substance_score: adjustedSubstance,
    },
    fair_take: fairTake || "Analysis verified with corrections.",
    confidence: 0.75,
    needs_human_review: false,
  };
}

export function buildFallbackVerifierOutput(criticOutput: CriticOutput): VerifierOutput {
  return {
    verification_status: "passed",
    critic_corrections: [],
    extractor_corrections: [],
    missed_context: [],
    factual_errors: [],
    score_adjustments: {
      original_deception_score: criticOutput.deception_score,
      adjusted_deception_score: criticOutput.deception_score,
      adjustment_reason: "Verifier unavailable - using Critic scores",
      original_substance_score: criticOutput.substance_score,
      adjusted_substance_score: criticOutput.substance_score,
    },
    fair_take: criticOutput.overall_take,
    confidence: 0.7,
    needs_human_review: true,
    review_reason: "Automated verification failed",
  };
}

export function resolveFinalScores(
  criticOutput: CriticOutput,
  verifierOutput: VerifierOutput | null
): {
  finalDeceptionScore: number;
  finalSubstanceScore: number;
  finalNoveltyScore?: number;
  finalRigorScore?: number;
} {
  return {
    finalDeceptionScore: clampScore(
      verifierOutput?.score_adjustments.adjusted_deception_score ?? criticOutput.deception_score
    ),
    finalSubstanceScore: clampScore(
      verifierOutput?.score_adjustments.adjusted_substance_score ?? criticOutput.substance_score
    ),
    ...(criticOutput.novelty_score !== undefined
      ? { finalNoveltyScore: clampScore(criticOutput.novelty_score) }
      : {}),
    ...(criticOutput.rigor_score !== undefined
      ? { finalRigorScore: clampScore(criticOutput.rigor_score) }
      : {}),
  };
}

// ============================================================================
// IN-FLIGHT JOB DEDUPLICATION, PIPELINE TIMEOUT & WEBHOOK RETRY POLICY
// ============================================================================

export const DEFAULT_IN_FLIGHT_TTL_MS = 15 * 60 * 1000; // 15 min (aligned with STUCK_JOB_THRESHOLD_MS)
export const DEFAULT_PIPELINE_TIMEOUT_MS = 12 * 60 * 1000; // 12 min overall pipeline timeout

export interface InFlightJobEntry {
  readonly videoId: string;
  readonly runGeneration?: number;
  readonly startedAt: number;
  readonly leaseId: number;
}

export type InFlightAcquireResult =
  | {
      readonly outcome: "acquired";
      readonly supersededPrevious: boolean;
      readonly leaseId: number;
    }
  | {
      readonly outcome: "duplicate_same_generation";
      readonly existing: InFlightJobEntry;
    }
  | {
      readonly outcome: "conflict_different_generation";
      readonly existing: InFlightJobEntry;
    };

export interface InFlightJobRegistryOptions {
  readonly ttlMs?: number;
}

export class InFlightJobRegistry {
  private readonly active = new Map<string, InFlightJobEntry>();
  private readonly ttlMs: number;
  private nextLeaseId = 0;

  constructor(options: InFlightJobRegistryOptions = {}) {
    this.ttlMs =
      typeof options.ttlMs === "number" && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_IN_FLIGHT_TTL_MS;
  }

  /**
   * Generation- and TTL-aware slot acquisition:
   *  - Empty slot -> `acquired`
   *  - Same generation within TTL -> `duplicate_same_generation` (idempotent 200)
   *  - Different generation within TTL -> `conflict_different_generation` (409 so Convex requeues)
   *  - Any existing slot past TTL -> evicted and superseded (`acquired`, `supersededPrevious: true`)
   */
  acquire(videoId: string, runGeneration?: number, nowMs = Date.now()): InFlightAcquireResult {
    const existing = this.active.get(videoId);
    if (existing) {
      const isStale = nowMs - existing.startedAt >= this.ttlMs;
      if (!isStale) {
        if (existing.runGeneration === runGeneration) {
          return { outcome: "duplicate_same_generation", existing };
        }
        return { outcome: "conflict_different_generation", existing };
      }
      // Stale slot exceeded TTL -> supersede/evict
    }

    const leaseId = ++this.nextLeaseId;
    this.active.set(videoId, { videoId, runGeneration, startedAt: nowMs, leaseId });
    return {
      outcome: "acquired",
      supersededPrevious: Boolean(existing),
      leaseId,
    };
  }

  tryAcquire(videoId: string, runGeneration?: number, nowMs = Date.now()): boolean {
    return this.acquire(videoId, runGeneration, nowMs).outcome === "acquired";
  }

  release(videoId: string, runGeneration?: number, leaseId?: number): boolean {
    const existing = this.active.get(videoId);
    if (!existing) return false;
    if (leaseId !== undefined && existing.leaseId !== leaseId) {
      return false;
    }
    if (existing.runGeneration !== runGeneration) {
      return false;
    }
    return this.active.delete(videoId);
  }

  isActive(videoId: string): boolean {
    return this.active.has(videoId);
  }

  get(videoId: string): InFlightJobEntry | undefined {
    return this.active.get(videoId);
  }

  get size(): number {
    return this.active.size;
  }
}

export function parsePositiveTimeoutMs(raw: string | undefined, fallbackMs: number): number {
  if (!raw) return fallbackMs;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallbackMs;
  }
  return Math.floor(parsed);
}

/**
 * Bound an async pipeline execution with an overall timeout and AbortController so hung
 * subprocesses cannot leak in-flight registry slots forever.
 */
export async function runWithTimeout<T>(
  operation: (controller: AbortController) => Promise<T>,
  timeoutMs: number,
  label = "Analysis pipeline"
): Promise<T> {
  const boundedMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_PIPELINE_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${boundedMs}ms`);
      err.name = "TimeoutError";
      controller.abort(err);
      reject(err);
    }, boundedMs);
  });

  const opPromise = Promise.resolve().then(() => operation(controller));
  // Avoid unhandled rejections if the underlying operation settles after timeout wins the race
  opPromise.catch(() => {});

  try {
    return await Promise.race([opPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export type WebhookHttpDisposition = "delivered" | "retryable" | "permanent_failure";

export function classifyWebhookHttpStatus(status: number): WebhookHttpDisposition {
  if (status >= 200 && status < 300) return "delivered";
  if (status === 408 || status === 429 || status >= 500) return "retryable";
  return "permanent_failure";
}

export function computeRetryBackoffMs(attempt: number, baseMs = 500, maxMs = 10_000): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * 2 ** safeAttempt);
}

export interface WebhookDeliveryOptions {
  readonly webhookSecret?: string;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly baseBackoffMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly sleepImpl?: (ms: number) => Promise<void>;
}

export interface WebhookDeliveryResult {
  readonly delivered: boolean;
  readonly attempts: number;
  readonly status?: number;
  readonly lastError?: string;
}

export async function deliverWebhookWithRetry(
  webhookUrl: string,
  payload: Record<string, unknown>,
  options: WebhookDeliveryOptions = {}
): Promise<WebhookDeliveryResult> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const baseBackoffMs = options.baseBackoffMs ?? 500;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl =
    options.sleepImpl ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastStatus: number | undefined;
  let lastError: string | undefined;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(options.webhookSecret
            ? { Authorization: `Bearer ${options.webhookSecret}` }
            : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timer);
      lastStatus = response.status;
      const disposition = classifyWebhookHttpStatus(response.status);

      if (disposition === "delivered") {
        return { delivered: true, attempts: attempt + 1, status: response.status };
      }

      const errorText = await response.text().catch(() => "");
      lastError = `HTTP ${response.status}${errorText ? `: ${errorText.slice(0, 200)}` : ""}`;

      if (disposition === "permanent_failure") {
        return {
          delivered: false,
          attempts: attempt + 1,
          status: response.status,
          lastError,
        };
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt + 1 < maxAttempts) {
      await sleepImpl(computeRetryBackoffMs(attempt, baseBackoffMs));
    }
  }

  return {
    delivered: false,
    attempts: maxAttempts,
    status: lastStatus,
    lastError,
  };
}
