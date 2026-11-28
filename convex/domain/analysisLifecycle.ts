// Canonical Analysis Job + Video Lifecycle State Machine (Pure, Zero-I/O)
// All status transitions in Convex mutations MUST flow through these pure guards.
// The finite transition matrix below is exported directly to Lean 4 (formal/lean/)
// and modeled concurrently in TLA+ (formal/tla/AnalysisJobLifecycle.tla).

import {
  MAX_RETRY_ATTEMPTS,
  MAX_RECOVERY_ATTEMPTS,
  STUCK_JOB_THRESHOLD_MS,
  ERROR_CODES,
  type JobStatus,
  type VideoStatus,
  type ChannelJobStatus,
  type PipelineStep,
  type ErrorCode,
} from "./constants";
import { clampUnitInterval } from "./scoring";

/**
 * Canonical YouTube video ID extractor (single source of truth for frontend & Convex).
 */
export function extractYouTubeId(rawUrl: string): string | null {
  const url = rawUrl.trim();
  if (!url) return null;

  const patterns = [
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})(?:[&#?/]|$)/,
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([^&\n?#]+)/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) return match[1];
  }
  return null;
}

/**
 * Constant-time string comparison (safe in Convex V8 runtime without node:crypto).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

// ============================================================================
// EXPLICIT FINITE STATE MACHINE TRANSITION TABLE
// ============================================================================

export const AUTOMATED_JOB_EVENTS = [
  "claim",
  "advance_step",
  "complete",
  "fail_retryable",
  "fail_permanent",
  "recover_requeue",
  "recover_fail",
  "resubmit",
] as const;
export type AutomatedJobEvent = (typeof AUTOMATED_JOB_EVENTS)[number];

export interface JobTransitionRule {
  readonly from: JobStatus;
  readonly event: AutomatedJobEvent;
  readonly allowed: boolean;
  readonly nextJobStatus: JobStatus;
  readonly nextVideoStatus: VideoStatus;
  readonly bumpRunGeneration: boolean;
  readonly clearStartedAt: boolean;
}

/**
 * Total 4 (JobStatus) x 8 (AutomatedJobEvent) = 32-entry transition table.
 * Key invariants verified by Lean 4 (`decide`) and TLA+ (`AnalysisJobLifecycle.tla`):
 *   1. `completed` is strictly terminal under ALL automated events (allowed=false).
 *   2. Every allowed transition projects a coherent `VideoStatus`:
 *        queued -> pending, processing -> analyzing, completed -> completed, failed -> failed.
 *   3. `claim` always increments `runGeneration` (fencing token).
 *   4. Any transition returning to `queued` clears `startedAt` so stuck-job timers reset.
 */
export const JOB_TRANSITION_TABLE: readonly JobTransitionRule[] = [
  // From: queued
  { from: "queued", event: "claim", allowed: true, nextJobStatus: "processing", nextVideoStatus: "analyzing", bumpRunGeneration: true, clearStartedAt: false },
  { from: "queued", event: "advance_step", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "complete", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "fail_retryable", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "fail_permanent", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "recover_requeue", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "recover_fail", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },
  { from: "queued", event: "resubmit", allowed: false, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: false },

  // From: processing
  { from: "processing", event: "claim", allowed: false, nextJobStatus: "processing", nextVideoStatus: "analyzing", bumpRunGeneration: false, clearStartedAt: false },
  { from: "processing", event: "advance_step", allowed: true, nextJobStatus: "processing", nextVideoStatus: "analyzing", bumpRunGeneration: false, clearStartedAt: false },
  { from: "processing", event: "complete", allowed: true, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "processing", event: "fail_retryable", allowed: true, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: true },
  { from: "processing", event: "fail_permanent", allowed: true, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "processing", event: "recover_requeue", allowed: true, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: true },
  { from: "processing", event: "recover_fail", allowed: true, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "processing", event: "resubmit", allowed: false, nextJobStatus: "processing", nextVideoStatus: "analyzing", bumpRunGeneration: false, clearStartedAt: false },

  // From: completed (STRICTLY TERMINAL under all automated events)
  { from: "completed", event: "claim", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "advance_step", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "complete", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "fail_retryable", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "fail_permanent", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "recover_requeue", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "recover_fail", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "completed", event: "resubmit", allowed: false, nextJobStatus: "completed", nextVideoStatus: "completed", bumpRunGeneration: false, clearStartedAt: false },

  // From: failed (recoverable via resubmit)
  { from: "failed", event: "claim", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "advance_step", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "complete", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "fail_retryable", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "fail_permanent", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "recover_requeue", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "recover_fail", allowed: false, nextJobStatus: "failed", nextVideoStatus: "failed", bumpRunGeneration: false, clearStartedAt: false },
  { from: "failed", event: "resubmit", allowed: true, nextJobStatus: "queued", nextVideoStatus: "pending", bumpRunGeneration: false, clearStartedAt: true },
] as const;

export function lookupJobTransition(
  from: JobStatus,
  event: AutomatedJobEvent
): JobTransitionRule {
  const rule = JOB_TRANSITION_TABLE.find(
    (entry) => entry.from === from && entry.event === event
  );
  if (!rule) {
    throw new Error(`Missing transition rule for (${from}, ${event})`);
  }
  return rule;
}

export function projectVideoStatusForStep(
  jobStatus: JobStatus,
  currentStep?: PipelineStep
): VideoStatus {
  switch (jobStatus) {
    case "queued":
      return "pending";
    case "processing":
      return currentStep === "fetching_transcript" ? "fetching_transcript" : "analyzing";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
  }
}

// ============================================================================
// PURE LIFECYCLE DECISION FUNCTIONS (CONSUMED BY ATOMIC CONVEX MUTATIONS)
// ============================================================================

export interface JobSnapshot {
  readonly status: JobStatus;
  readonly attempts: number;
  readonly runGeneration?: number;
  readonly startedAt?: number;
}

export type ClaimDecision =
  | {
      readonly allowed: true;
      readonly nextJobStatus: "processing";
      readonly nextVideoStatus: "analyzing";
      readonly nextRunGeneration: number;
    }
  | {
      readonly allowed: false;
      readonly code: ErrorCode;
      readonly reason: string;
    };

export function decideClaimJob(job: JobSnapshot): ClaimDecision {
  const rule = lookupJobTransition(job.status, "claim");
  if (!rule.allowed) {
    return {
      allowed: false,
      code:
        job.status === "completed"
          ? ERROR_CODES.TERMINAL_STATE_IMMUTABLE
          : ERROR_CODES.ALREADY_IN_PROGRESS,
      reason: `Cannot claim job in status "${job.status}"`,
    };
  }
  return {
    allowed: true,
    nextJobStatus: "processing",
    nextVideoStatus: "analyzing",
    nextRunGeneration: (job.runGeneration ?? 0) + 1,
  };
}

export type WebhookCompletionDecision =
  | {
      readonly action: "commit";
      readonly nextJobStatus: "completed";
      readonly nextVideoStatus: "completed";
    }
  | {
      readonly action: "ignore_already_completed";
      readonly reason: string;
    }
  | {
      readonly action: "reject_stale_generation";
      readonly code: ErrorCode;
      readonly reason: string;
    }
  | {
      readonly action: "reject_invalid_state";
      readonly code: ErrorCode;
      readonly reason: string;
    };

export function decideWebhookCompletion(
  job: JobSnapshot,
  incomingRunGeneration?: number
): WebhookCompletionDecision {
  if (job.status === "completed") {
    return {
      action: "ignore_already_completed",
      reason: "Job already completed; ignoring duplicate completion webhook",
    };
  }

  const rule = lookupJobTransition(job.status, "complete");
  if (!rule.allowed) {
    return {
      action: "reject_invalid_state",
      code: ERROR_CODES.TERMINAL_STATE_IMMUTABLE,
      reason: `Cannot complete job in status "${job.status}"`,
    };
  }

  if (
    incomingRunGeneration !== undefined &&
    job.runGeneration !== undefined &&
    incomingRunGeneration !== job.runGeneration
  ) {
    return {
      action: "reject_stale_generation",
      code: ERROR_CODES.STALE_RUN_GENERATION,
      reason: `Stale completion webhook: expected runGeneration=${job.runGeneration}, got ${incomingRunGeneration}`,
    };
  }

  return {
    action: "commit",
    nextJobStatus: "completed",
    nextVideoStatus: "completed",
  };
}

export type WebhookFailureDecision =
  | {
      readonly action: "mark_failed";
      readonly nextJobStatus: "failed";
      readonly nextVideoStatus: "failed";
      readonly nextAttempts: number;
    }
  | {
      readonly action: "ignore_already_completed";
      readonly reason: string;
    }
  | {
      readonly action: "reject_stale_generation";
      readonly code: ErrorCode;
      readonly reason: string;
    }
  | {
      readonly action: "reject_invalid_state";
      readonly code: ErrorCode;
      readonly reason: string;
    };

export function decideWebhookFailure(
  job: JobSnapshot,
  incomingRunGeneration?: number
): WebhookFailureDecision {
  if (job.status === "completed") {
    return {
      action: "ignore_already_completed",
      reason: "Job already completed; ignoring stale failure webhook",
    };
  }

  const rule = lookupJobTransition(job.status, "fail_permanent");
  if (!rule.allowed) {
    return {
      action: "reject_invalid_state",
      code: ERROR_CODES.TERMINAL_STATE_IMMUTABLE,
      reason: `Cannot fail job in status "${job.status}"`,
    };
  }

  if (
    incomingRunGeneration !== undefined &&
    job.runGeneration !== undefined &&
    incomingRunGeneration !== job.runGeneration
  ) {
    return {
      action: "reject_stale_generation",
      code: ERROR_CODES.STALE_RUN_GENERATION,
      reason: `Stale failure webhook: expected runGeneration=${job.runGeneration}, got ${incomingRunGeneration}`,
    };
  }

  return {
    action: "mark_failed",
    nextJobStatus: "failed",
    nextVideoStatus: "failed",
    nextAttempts: job.attempts + 1,
  };
}

export type DispatchFailureDecision =
  | {
      readonly action: "requeue";
      readonly nextJobStatus: "queued";
      readonly nextVideoStatus: "pending";
      readonly nextAttempts: number;
      readonly clearStartedAt: true;
    }
  | {
      readonly action: "mark_failed";
      readonly nextJobStatus: "failed";
      readonly nextVideoStatus: "failed";
      readonly nextAttempts: number;
    }
  | {
      readonly action: "noop";
      readonly reason: string;
    };

export function decideDispatchFailure(
  job: JobSnapshot,
  options?: {
    readonly incomingRunGeneration?: number;
    readonly allowRetry?: boolean;
    readonly maxRetryAttempts?: number;
  }
): DispatchFailureDecision {
  if (job.status !== "processing") {
    return {
      action: "noop",
      reason: `Job is no longer processing (status="${job.status}")`,
    };
  }

  if (
    options?.incomingRunGeneration !== undefined &&
    job.runGeneration !== undefined &&
    options.incomingRunGeneration !== job.runGeneration
  ) {
    return {
      action: "noop",
      reason: `Stale dispatch failure for runGeneration=${options.incomingRunGeneration} (current=${job.runGeneration})`,
    };
  }

  const allowRetry = options?.allowRetry ?? true;
  const maxRetries = options?.maxRetryAttempts ?? MAX_RETRY_ATTEMPTS;
  const nextAttempts = job.attempts + 1;

  if (allowRetry && job.attempts < maxRetries) {
    return {
      action: "requeue",
      nextJobStatus: "queued",
      nextVideoStatus: "pending",
      nextAttempts,
      clearStartedAt: true,
    };
  }

  return {
    action: "mark_failed",
    nextJobStatus: "failed",
    nextVideoStatus: "failed",
    nextAttempts,
  };
}

export type StuckRecoveryDecision =
  | {
      readonly action: "requeued";
      readonly nextJobStatus: "queued";
      readonly nextVideoStatus: "pending";
      readonly nextAttempts: number;
      readonly clearStartedAt: true;
    }
  | {
      readonly action: "marked_failed";
      readonly nextJobStatus: "failed";
      readonly nextVideoStatus: "failed";
      readonly nextAttempts: number;
    }
  | {
      readonly action: "noop";
      readonly reason: string;
    };

export function decideStuckJobRecovery(
  job: JobSnapshot,
  nowMs: number,
  options?: {
    readonly thresholdMs?: number;
    readonly maxRecoveryAttempts?: number;
  }
): StuckRecoveryDecision {
  if (job.status !== "processing") {
    return {
      action: "noop",
      reason: `Job is not processing (status="${job.status}")`,
    };
  }

  const thresholdMs = options?.thresholdMs ?? STUCK_JOB_THRESHOLD_MS;
  if (typeof job.startedAt !== "number" || nowMs - job.startedAt <= thresholdMs) {
    return {
      action: "noop",
      reason: "Job has not exceeded stuck threshold",
    };
  }

  const maxRecovery = options?.maxRecoveryAttempts ?? MAX_RECOVERY_ATTEMPTS;
  const nextAttempts = job.attempts + 1;

  if (nextAttempts > maxRecovery) {
    return {
      action: "marked_failed",
      nextJobStatus: "failed",
      nextVideoStatus: "failed",
      nextAttempts,
    };
  }

  return {
    action: "requeued",
    nextJobStatus: "queued",
    nextVideoStatus: "pending",
    nextAttempts,
    clearStartedAt: true,
  };
}

export type SubmitExistingDecision =
  | { readonly action: "noop_already_exists" }
  | { readonly action: "create_job"; readonly resetVideoToPending: boolean }
  | { readonly action: "reset_failed_job" };

export function decideSubmitExistingVideo(
  videoStatus: VideoStatus,
  existingJob: { readonly status: JobStatus } | null
): SubmitExistingDecision {
  // Completed videos stay completed (use explicit resetForReanalysis to re-run)
  if (videoStatus === "completed") {
    return { action: "noop_already_exists" };
  }

  if (!existingJob) {
    return {
      action: "create_job",
      resetVideoToPending: videoStatus === "failed",
    };
  }

  const rule = lookupJobTransition(existingJob.status, "resubmit");
  if (rule.allowed) {
    return { action: "reset_failed_job" };
  }

  return { action: "noop_already_exists" };
}

export function decideChannelJobClaim(
  status: ChannelJobStatus
): { readonly allowed: true; readonly nextStatus: "fetching_videos" } | { readonly allowed: false; readonly reason: string } {
  if (status !== "queued") {
    return {
      allowed: false,
      reason: `Job is not in queued state (current: ${status})`,
    };
  }
  return { allowed: true, nextStatus: "fetching_videos" };
}

// ============================================================================
// WEBHOOK PAYLOAD SANITIZATION (PURE)
// ============================================================================

export interface RawWebhookNugget {
  insight?: unknown;
  quote?: unknown;
  timestamp?: unknown;
  conditions_when_true?: unknown;
  confidence?: unknown;
}

export interface SanitizedWebhookNugget {
  insight: string;
  quote: string;
  timestamp?: string;
  conditions_when_true: string;
  confidence: number;
}

export function sanitizeWebhookNuggets(
  nuggets: readonly RawWebhookNugget[] | undefined | null
): SanitizedWebhookNugget[] {
  if (!Array.isArray(nuggets)) return [];
  return nuggets.map((nugget) => ({
    insight: typeof nugget.insight === "string" ? nugget.insight : "",
    quote: typeof nugget.quote === "string" ? nugget.quote : "",
    timestamp:
      typeof nugget.timestamp === "string" && nugget.timestamp.trim().length > 0
        ? nugget.timestamp
        : undefined,
    conditions_when_true:
      typeof nugget.conditions_when_true === "string" && nugget.conditions_when_true.length > 0
        ? nugget.conditions_when_true
        : "Context not specified",
    confidence: clampUnitInterval(
      typeof nugget.confidence === "number" ? nugget.confidence : undefined,
      0.5
    ),
  }));
}

export interface SanitizedWebhookExtractorOutput {
  tools: Array<{
    tool: string;
    purpose: string;
    alternatives: string[];
    pricing: string;
  }>;
  principles: Array<{
    principle: string;
    explanation: string;
    application: string;
  }>;
}

export function sanitizeWebhookExtractorOutput(
  extractorOutput: {
    tools_mentioned?: ReadonlyArray<{
      tool?: unknown;
      purpose?: unknown;
      alternatives?: unknown;
      pricing?: unknown;
    }>;
    key_principles?: ReadonlyArray<{
      principle?: unknown;
      explanation?: unknown;
      application?: unknown;
    }>;
  } | null | undefined
): SanitizedWebhookExtractorOutput | undefined {
  if (!extractorOutput) return undefined;

  return {
    tools: (Array.isArray(extractorOutput.tools_mentioned)
      ? extractorOutput.tools_mentioned
      : []
    ).map((t) => ({
      tool: typeof t.tool === "string" ? t.tool : "",
      purpose: typeof t.purpose === "string" ? t.purpose : "",
      alternatives: Array.isArray(t.alternatives)
        ? t.alternatives.filter((a: unknown): a is string => typeof a === "string")
        : [],
      pricing: typeof t.pricing === "string" && t.pricing.length > 0 ? t.pricing : "Unknown",
    })),
    principles: (Array.isArray(extractorOutput.key_principles)
      ? extractorOutput.key_principles
      : []
    ).map((p) => ({
      principle: typeof p.principle === "string" ? p.principle : "",
      explanation: typeof p.explanation === "string" ? p.explanation : "",
      application: typeof p.application === "string" ? p.application : "",
    })),
  };
}
