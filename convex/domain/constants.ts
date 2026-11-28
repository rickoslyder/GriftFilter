// Canonical domain constants, literal unions, thresholds, and shared contracts
// Single source of truth shared by Convex backend, Next.js frontend, tests, and Lean 4 proofs.

export const VIDEO_STATUSES = [
  "pending",
  "fetching_transcript",
  "analyzing",
  "completed",
  "failed",
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const JOB_STATUSES = [
  "queued",
  "processing",
  "completed",
  "failed",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const PIPELINE_STEPS = [
  "fetching_transcript",
  "running_critic",
  "running_extractor",
  "running_verifier",
  "indexing_nuggets",
] as const;
export type PipelineStep = (typeof PIPELINE_STEPS)[number];

export const CHANNEL_JOB_STATUSES = [
  "queued",
  "fetching_videos",
  "processing",
  "completed",
  "failed",
] as const;
export type ChannelJobStatus = (typeof CHANNEL_JOB_STATUSES)[number];

export const ACTIVE_CHANNEL_JOB_STATUSES: readonly ChannelJobStatus[] = [
  "queued",
  "fetching_videos",
  "processing",
] as const;

export const VERIFICATION_STATUSES = [
  "passed",
  "passed_with_corrections",
  "needs_review",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const NUGGET_CATEGORIES = [
  "tactic",
  "tool",
  "framework",
  "principle",
  "warning",
  "template",
  "checklist",
  "other",
] as const;
export type NuggetCategory = (typeof NUGGET_CATEGORIES)[number];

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

export const USER_TIERS = ["free", "pro", "power", "team"] as const;
export type UserTier = (typeof USER_TIERS)[number];

export const SUBSTANCE_TRENDS = ["improving", "declining", "stable"] as const;
export type SubstanceTrend = (typeof SUBSTANCE_TRENDS)[number];

export const TRUST_RATINGS = ["high", "medium", "low"] as const;
export type TrustRating = (typeof TRUST_RATINGS)[number];

export const SCORE_BANDS = ["low", "medium", "high"] as const;
export type ScoreBand = (typeof SCORE_BANDS)[number];

export const DECEPTION_TIERS = [
  "genuinely_educational",
  "mostly_legitimate",
  "moderately_promotional",
  "marketing_heavy",
  "heavy_grift",
  "pure_grift",
] as const;
export type DeceptionTier = (typeof DECEPTION_TIERS)[number];

export const CONTENT_VERDICTS = [
  "gem",
  "solid_value",
  "honest_lightweight",
  "valuable_but_hyped",
  "mixed_promo",
  "promotional_fluff",
  "manipulative_nuggets",
  "heavy_grift_mixed",
  "pure_grift",
] as const;
export type ContentVerdict = (typeof CONTENT_VERDICTS)[number];

export const ERROR_CODES = {
  INVALID_YOUTUBE_URL: "INVALID_YOUTUBE_URL",
  MONTHLY_LIMIT_REACHED: "MONTHLY_LIMIT_REACHED",
  VIDEO_NOT_FOUND: "VIDEO_NOT_FOUND",
  JOB_NOT_FOUND: "JOB_NOT_FOUND",
  STALE_RUN_GENERATION: "STALE_RUN_GENERATION",
  TERMINAL_STATE_IMMUTABLE: "TERMINAL_STATE_IMMUTABLE",
  ALREADY_IN_PROGRESS: "ALREADY_IN_PROGRESS",
  NO_TRANSCRIPT: "NO_TRANSCRIPT",
  WEBHOOK_UNAUTHORIZED: "WEBHOOK_UNAUTHORIZED",
  WEBHOOK_MISCONFIGURED: "WEBHOOK_MISCONFIGURED",
  WORKER_REJECTED: "WORKER_REJECTED",
  FEED_FETCH_FAILED: "FEED_FETCH_FAILED",
  CHANNEL_JOB_ACTIVE: "CHANNEL_JOB_ACTIVE",
  SEARCH_FAILED: "SEARCH_FAILED",
  CLIPBOARD_FAILED: "CLIPBOARD_FAILED",
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

// Operational thresholds (single source of truth)
export const MAX_RETRY_ATTEMPTS = 3;
export const MAX_RECOVERY_ATTEMPTS = 2;
export const STUCK_JOB_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes
export const MIN_TRANSCRIPT_LENGTH = 50;
export const INLINE_TRANSCRIPT_MAX_CHARS = 100_000;

// Scoring thresholds
export const SCORE_MIN = 0;
export const SCORE_MAX = 100;
export const SCORE_HIGH_THRESHOLD = 70;
export const SCORE_MEDIUM_THRESHOLD = 40;
export const TRUST_HIGH_MAX_DECEPTION = 30;
export const TRUST_MEDIUM_MAX_DECEPTION = 60;
export const TREND_DELTA_THRESHOLD = 10;

export interface PipelineStepMeta {
  readonly key: PipelineStep;
  readonly label: string;
  readonly description: string;
}

export const PIPELINE_STEP_META: readonly PipelineStepMeta[] = [
  {
    key: "fetching_transcript",
    label: "Fetching Transcript",
    description: "Getting video transcript from YouTube",
  },
  {
    key: "running_critic",
    label: "Ruthless Critic",
    description: "Opus 4.5 analyzing for marketing tactics",
  },
  {
    key: "running_extractor",
    label: "Extractor",
    description: "Sonnet 4.5 extracting actionable insights",
  },
  {
    key: "running_verifier",
    label: "Verifier",
    description: "Sonnet 4.5 checking for fairness",
  },
  {
    key: "indexing_nuggets",
    label: "Indexing",
    description: "Saving insights to the library",
  },
] as const;

// Shared parsed JSON payload contracts (used by webhook, export, and results UI)
export interface MisleadingPoint {
  claim: string;
  quote: string;
  timestamp?: string;
  why_misleading: string;
  what_would_make_it_true?: string;
  severity: ClaimSeverity;
}

export interface ValidNugget {
  insight: string;
  quote: string;
  timestamp?: string;
  conditions_when_true: string;
  confidence: number;
}

export interface PlaybookStep {
  step_number: number;
  action: string;
  details: string;
  tools_needed: string[];
  prerequisites?: string[];
  time_estimate: string;
  cost_estimate?: string;
  failure_modes: string[];
  source_nugget_index?: number;
}

export interface Checklist {
  title: string;
  context: string;
  items: string[];
}

export interface TemplateItem {
  title: string;
  type: string;
  template: string;
  personalization_required: string[];
  example_filled?: string;
}

export interface KeyPrinciple {
  principle: string;
  explanation: string;
  application: string;
}

export interface ToolMentioned {
  tool: string;
  purpose: string;
  alternatives: string[];
  pricing: string;
}

export interface CriticCorrection {
  original_claim: string;
  issue: string;
  correction: string;
  severity: CorrectionSeverity;
}

export interface ExtractorCorrection {
  original_item: string;
  issue: string;
  correction: string;
}

export interface MissedContext {
  context: string;
  impact: string;
  source: string;
}

export interface VerifierCorrections {
  critic_corrections?: CriticCorrection[];
  extractor_corrections?: ExtractorCorrection[];
  missed_context?: MissedContext[];
}
