// Pure, zero-React UI state machines, discriminated unions, and view derivations.
// Guarded by monotonic requestGen counters so out-of-order responses, double submits,
// AbortErrors, HTML 5xx responses, and missing records NEVER leave a user stuck.

import {
  PIPELINE_STEP_META,
  ACTIVE_CHANNEL_JOB_STATUSES,
  type VideoStatus,
  type JobStatus,
  type PipelineStep,
  type ChannelJobStatus,
  type PipelineStepMeta,
  type TrustRating,
} from "@/convex/domain/constants";
import { classifyTrustRating } from "@/convex/domain/scoring";
import { extractYouTubeId } from "@/convex/domain/analysisLifecycle";

// ============================================================================
// ERROR NORMALIZATION (HTML / 5xx / AbortError / Malformed Payloads)
// ============================================================================

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  return name === "AbortError";
}

export function normalizeClientError(error: unknown, fallback: string): string {
  if (isAbortError(error)) {
    return "Request cancelled.";
  }

  let rawMessage = "";
  if (error instanceof Error) {
    rawMessage = error.message;
  } else if (typeof error === "string") {
    rawMessage = error;
  } else if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    rawMessage = (error as { message: string }).message;
  }

  const trimmed = rawMessage.trim();
  if (!trimmed || trimmed === "[object Object]") {
    return fallback;
  }

  // Never dump raw HTML error pages from proxies / gateways into the UI
  if (/^\s*<!doctype\s+html/i.test(trimmed) || /<\s*html[\s>]/i.test(trimmed)) {
    return "The server returned an unexpected response. Please try again in a moment.";
  }

  // Cap excessively verbose stack dumps / raw payloads
  if (trimmed.length > 300) {
    return `${trimmed.slice(0, 297)}...`;
  }

  return trimmed;
}

// ============================================================================
// 1. HOME VIDEO SUBMISSION STATE MACHINE
// ============================================================================

export type VideoSubmitState =
  | { readonly status: "idle"; readonly url: string; readonly requestGen: number }
  | {
      readonly status: "validation_error";
      readonly url: string;
      readonly error: string;
      readonly requestGen: number;
    }
  | { readonly status: "submitting"; readonly url: string; readonly requestGen: number }
  | {
      readonly status: "redirecting";
      readonly url: string;
      readonly videoId: string;
      readonly requestGen: number;
    }
  | {
      readonly status: "error";
      readonly url: string;
      readonly error: string;
      readonly requestGen: number;
    };

export type VideoSubmitAction =
  | { readonly type: "EDIT_URL"; readonly url: string }
  | { readonly type: "SUBMIT_BEGIN"; readonly requestGen: number }
  | { readonly type: "SUBMIT_SUCCEEDED"; readonly requestGen: number; readonly videoId: string }
  | { readonly type: "SUBMIT_FAILED"; readonly requestGen: number; readonly error: string }
  | { readonly type: "RESET"; readonly requestGen?: number };

export const INITIAL_VIDEO_SUBMIT_STATE: VideoSubmitState = {
  status: "idle",
  url: "",
  requestGen: 0,
};

export function isVideoSubmitBusy(state: VideoSubmitState): boolean {
  return state.status === "submitting" || state.status === "redirecting";
}

export function videoSubmitReducer(
  state: VideoSubmitState,
  action: VideoSubmitAction
): VideoSubmitState {
  switch (action.type) {
    case "EDIT_URL": {
      if (state.status === "submitting" || state.status === "redirecting") {
        return state;
      }
      return {
        status: "idle",
        url: action.url,
        requestGen: state.requestGen,
      };
    }

    case "SUBMIT_BEGIN": {
      // Prevent duplicate concurrent submits while in flight or stale generation replay
      if (isVideoSubmitBusy(state) || action.requestGen <= state.requestGen) {
        return state;
      }
      const ytId = extractYouTubeId(state.url);
      if (!ytId) {
        return {
          status: "validation_error",
          url: state.url,
          error: "Please enter a valid YouTube URL",
          requestGen: state.requestGen,
        };
      }
      return {
        status: "submitting",
        url: state.url.trim(),
        requestGen: action.requestGen,
      };
    }

    case "SUBMIT_SUCCEEDED": {
      if (state.status !== "submitting" || action.requestGen !== state.requestGen) {
        return state;
      }
      return {
        status: "redirecting",
        url: state.url,
        videoId: action.videoId,
        requestGen: state.requestGen,
      };
    }

    case "SUBMIT_FAILED": {
      if (state.status !== "submitting" || action.requestGen !== state.requestGen) {
        return state;
      }
      return {
        status: "error",
        url: state.url,
        error: action.error,
        requestGen: state.requestGen,
      };
    }

    case "RESET": {
      const nextGen =
        action.requestGen !== undefined && action.requestGen > state.requestGen
          ? action.requestGen
          : state.requestGen + 1;
      return {
        status: "idle",
        url: state.url,
        requestGen: nextGen,
      };
    }
  }
}

// ============================================================================
// 2. SEMANTIC SEARCH STATE MACHINE (MONOTONIC requestGen GUARD)
// ============================================================================

export type SearchState<T> =
  | { readonly status: "idle"; readonly draftQuery: string; readonly requestGen: number }
  | {
      readonly status: "searching";
      readonly draftQuery: string;
      readonly executedQuery: string;
      readonly requestGen: number;
    }
  | {
      readonly status: "success";
      readonly draftQuery: string;
      readonly executedQuery: string;
      readonly results: readonly T[];
      readonly requestGen: number;
    }
  | {
      readonly status: "empty";
      readonly draftQuery: string;
      readonly executedQuery: string;
      readonly requestGen: number;
    }
  | {
      readonly status: "error";
      readonly draftQuery: string;
      readonly executedQuery: string;
      readonly error: string;
      readonly requestGen: number;
    };

export type SearchAction<T> =
  | { readonly type: "SET_DRAFT"; readonly draftQuery: string }
  | { readonly type: "START_SEARCH"; readonly requestGen: number; readonly query?: string }
  | { readonly type: "SEARCH_RESOLVED"; readonly requestGen: number; readonly results: readonly T[] }
  | { readonly type: "SEARCH_FAILED"; readonly requestGen: number; readonly error: string }
  | { readonly type: "SEARCH_ABORTED"; readonly requestGen: number }
  | { readonly type: "CLEAR"; readonly requestGen: number };

export function createInitialSearchState<T>(): SearchState<T> {
  return {
    status: "idle",
    draftQuery: "",
    requestGen: 0,
  };
}

export function searchReducer<T>(
  state: SearchState<T>,
  action: SearchAction<T>
): SearchState<T> {
  switch (action.type) {
    case "SET_DRAFT": {
      return {
        ...state,
        draftQuery: action.draftQuery,
      };
    }

    case "START_SEARCH": {
      if (action.requestGen <= state.requestGen) {
        return state;
      }
      const trimmed = (action.query ?? state.draftQuery).trim();
      if (!trimmed) {
        return state;
      }
      return {
        status: "searching",
        draftQuery: state.draftQuery,
        executedQuery: trimmed,
        requestGen: action.requestGen,
      };
    }

    case "SEARCH_RESOLVED": {
      // Strictly drop stale or out-of-order responses
      if (state.status !== "searching" || action.requestGen !== state.requestGen) {
        return state;
      }
      if (!Array.isArray(action.results) || action.results.length === 0) {
        return {
          status: "empty",
          draftQuery: state.draftQuery,
          executedQuery: state.executedQuery,
          requestGen: state.requestGen,
        };
      }
      return {
        status: "success",
        draftQuery: state.draftQuery,
        executedQuery: state.executedQuery,
        results: action.results,
        requestGen: state.requestGen,
      };
    }

    case "SEARCH_FAILED": {
      if (state.status !== "searching" || action.requestGen !== state.requestGen) {
        return state;
      }
      return {
        status: "error",
        draftQuery: state.draftQuery,
        executedQuery: state.executedQuery,
        error: action.error,
        requestGen: state.requestGen,
      };
    }

    case "SEARCH_ABORTED": {
      if (state.status !== "searching" || action.requestGen !== state.requestGen) {
        return state;
      }
      return {
        status: "idle",
        draftQuery: state.draftQuery,
        requestGen: state.requestGen,
      };
    }

    case "CLEAR": {
      const nextGen =
        action.requestGen > state.requestGen ? action.requestGen : state.requestGen + 1;
      return {
        status: "idle",
        draftQuery: "",
        requestGen: nextGen,
      };
    }
  }
}

// ============================================================================
// 3. VIDEO DETAIL & ANALYSIS PROGRESS VIEW DERIVATION ("NO USER STUCK")
// ============================================================================

export interface ProgressStepView {
  readonly meta: PipelineStepMeta;
  readonly state: "complete" | "current" | "pending";
}

export interface DerivedAnalysisProgress {
  readonly currentStepIndex: number;
  readonly progressPercent: number;
  readonly steps: readonly ProgressStepView[];
}

export function deriveAnalysisProgress(
  video: { readonly status: VideoStatus },
  job: { readonly currentStep?: PipelineStep } | null | undefined
): DerivedAnalysisProgress {
  const currentStepIndex = job?.currentStep
    ? PIPELINE_STEP_META.findIndex((s) => s.key === job.currentStep)
    : video.status === "fetching_transcript"
      ? 0
      : -1;

  const progressPercent =
    currentStepIndex >= 0
      ? Math.round(((currentStepIndex + 1) / PIPELINE_STEP_META.length) * 100)
      : video.status === "pending"
        ? 0
        : video.status === "completed"
          ? 100
          : 10;

  const steps: ProgressStepView[] = PIPELINE_STEP_META.map((meta, index) => ({
    meta,
    state:
      currentStepIndex > index
        ? "complete"
        : currentStepIndex === index
          ? "current"
          : "pending",
  }));

  return {
    currentStepIndex,
    progressPercent,
    steps,
  };
}

export interface VideoLike {
  readonly status: VideoStatus;
  readonly errorMessage?: string;
}

export interface JobLike {
  readonly status: JobStatus;
  readonly currentStep?: PipelineStep;
  readonly lastError?: string;
}

export type VideoPageView<TVideo extends VideoLike, TAnalysis, TJob extends JobLike> =
  | { readonly kind: "loading" }
  | { readonly kind: "not_found" }
  | {
      readonly kind: "failed";
      readonly video: TVideo;
      readonly job: TJob | null | undefined;
      readonly errorMessage: string;
    }
  | {
      readonly kind: "in_progress";
      readonly video: TVideo;
      readonly job: TJob | null | undefined;
      readonly progress: DerivedAnalysisProgress;
    }
  | { readonly kind: "loading_analysis"; readonly video: TVideo }
  | { readonly kind: "missing_analysis"; readonly video: TVideo }
  | { readonly kind: "ready"; readonly video: TVideo; readonly analysis: TAnalysis };

export function deriveVideoPageView<TVideo extends VideoLike, TAnalysis, TJob extends JobLike>(
  video: TVideo | null | undefined,
  analysis: TAnalysis | null | undefined,
  job: TJob | null | undefined
): VideoPageView<TVideo, TAnalysis, TJob> {
  if (video === undefined) {
    return { kind: "loading" };
  }
  if (video === null) {
    return { kind: "not_found" };
  }

  if (video.status === "failed" || (video.status !== "completed" && job?.status === "failed")) {
    return {
      kind: "failed",
      video,
      job,
      errorMessage: video.errorMessage || job?.lastError || "An unknown error occurred",
    };
  }

  if (video.status !== "completed") {
    return {
      kind: "in_progress",
      video,
      job,
      progress: deriveAnalysisProgress(video, job),
    };
  }

  if (analysis === undefined) {
    return { kind: "loading_analysis", video };
  }
  if (analysis === null) {
    return { kind: "missing_analysis", video };
  }

  return { kind: "ready", video, analysis };
}

// ============================================================================
// 4. CHANNEL PAGE VIEW & BULK ANALYSIS STATE MACHINE
// ============================================================================

export type ChannelBulkState =
  | { readonly status: "idle"; readonly requestGen: number }
  | { readonly status: "submitting"; readonly requestGen: number }
  | { readonly status: "error"; readonly error: string; readonly requestGen: number };

export type ChannelBulkAction =
  | { readonly type: "SUBMIT_START"; readonly requestGen: number }
  | { readonly type: "SUBMIT_SUCCEEDED"; readonly requestGen: number }
  | { readonly type: "SUBMIT_FAILED"; readonly requestGen: number; readonly error: string }
  | { readonly type: "CLEAR_ERROR" };

export const INITIAL_CHANNEL_BULK_STATE: ChannelBulkState = {
  status: "idle",
  requestGen: 0,
};

export function channelBulkReducer(
  state: ChannelBulkState,
  action: ChannelBulkAction
): ChannelBulkState {
  switch (action.type) {
    case "SUBMIT_START": {
      if (state.status === "submitting" || action.requestGen <= state.requestGen) {
        return state;
      }
      return { status: "submitting", requestGen: action.requestGen };
    }
    case "SUBMIT_SUCCEEDED": {
      if (state.status !== "submitting" || action.requestGen !== state.requestGen) {
        return state;
      }
      return { status: "idle", requestGen: state.requestGen };
    }
    case "SUBMIT_FAILED": {
      if (state.status !== "submitting" || action.requestGen !== state.requestGen) {
        return state;
      }
      return { status: "error", error: action.error, requestGen: state.requestGen };
    }
    case "CLEAR_ERROR": {
      if (state.status !== "error") return state;
      return { status: "idle", requestGen: state.requestGen };
    }
  }
}

export function isChannelJobActive(
  channelJob: { readonly status: ChannelJobStatus } | null | undefined
): boolean {
  return Boolean(channelJob && ACTIVE_CHANNEL_JOB_STATUSES.includes(channelJob.status));
}

export type ChannelPageView<TChannel extends { readonly avgDeceptionScore?: number }> =
  | { readonly kind: "loading" }
  | { readonly kind: "not_found" }
  | {
      readonly kind: "ready";
      readonly channel: TChannel;
      readonly trustRating: TrustRating | null;
    };

export function deriveChannelPageView<TChannel extends { readonly avgDeceptionScore?: number }>(
  channel: TChannel | null | undefined
): ChannelPageView<TChannel> {
  if (channel === undefined) {
    return { kind: "loading" };
  }
  if (channel === null) {
    return { kind: "not_found" };
  }
  return {
    kind: "ready",
    channel,
    trustRating:
      channel.avgDeceptionScore !== undefined
        ? classifyTrustRating(channel.avgDeceptionScore)
        : null,
  };
}

// ============================================================================
// 5. SHARE / CLIPBOARD STATE MACHINE
// ============================================================================

export type ShareState =
  | { readonly status: "idle"; readonly requestGen: number }
  | { readonly status: "copied"; readonly requestGen: number }
  | { readonly status: "failed"; readonly requestGen: number };

export type ShareAction =
  | { readonly type: "COPIED"; readonly requestGen: number }
  | { readonly type: "FAILED"; readonly requestGen: number }
  | { readonly type: "RESET"; readonly requestGen: number };

export const INITIAL_SHARE_STATE: ShareState = {
  status: "idle",
  requestGen: 0,
};

export function shareReducer(state: ShareState, action: ShareAction): ShareState {
  switch (action.type) {
    case "COPIED":
      if (action.requestGen <= state.requestGen) {
        return state;
      }
      return { status: "copied", requestGen: action.requestGen };
    case "FAILED":
      if (action.requestGen <= state.requestGen) {
        return state;
      }
      return { status: "failed", requestGen: action.requestGen };
    case "RESET":
      if (action.requestGen !== state.requestGen) {
        return state;
      }
      return { status: "idle", requestGen: state.requestGen };
  }
}
