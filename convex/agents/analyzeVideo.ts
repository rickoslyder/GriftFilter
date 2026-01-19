"use node";
// Main analysis orchestration - calls external worker service
// Uses async webhook pattern to avoid Cloudflare timeouts

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";

// Worker service URL
const WORKER_URL = process.env.ANALYSIS_WORKER_URL || "https://griftfilter-worker.rbnk.uk";

// Convex deployment URL for webhook callbacks
const CONVEX_SITE_URL = process.env.CONVEX_SITE_URL || "https://agile-bass-829.convex.site";

// Type definitions for analysis outputs (matching worker types)
interface CriticOutput {
  overall_take: string;
  misleading_points: Array<{
    claim: string;
    quote: string;
    timestamp?: string;
    why_misleading: string;
    what_would_make_it_true: string;
    severity: "minor" | "moderate" | "major" | "egregious";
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
  marketing_to_instruction_ratio: number;
  one_line_roast: string;
}

interface ExtractorOutput {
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

interface VerifierOutput {
  verification_status: "passed" | "passed_with_corrections" | "needs_review";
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

interface WorkerResponse {
  success: boolean;
  error?: string;
  criticOutput?: CriticOutput;
  extractorOutput?: ExtractorOutput | null;
  verifierOutput?: VerifierOutput | null;
  finalDeceptionScore?: number;
  finalSubstanceScore?: number;
}

/**
 * Main analysis action - calls external worker service
 */
export const runAnalysis = internalAction({
  args: {
    videoId: v.id("videos"),
    skipVerifier: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; analysisId?: string; error?: string }> => {
    const { videoId, skipVerifier = false } = args;

    try {
      // 1. Get video and transcript
      const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (!video) {
        throw new Error("Video not found");
      }

      const transcript = video.transcriptText;
      if (!transcript || transcript.trim().length < 50) {
        throw new Error("No transcript available - run fetchTranscript first");
      }

      // Update job status
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        status: "processing",
        currentStep: "running_critic",
      });

      // 2. Call external worker service with async webhook pattern
      // This avoids Cloudflare's 100-second timeout by returning immediately
      // Results will be delivered via webhook to our HTTP endpoint
      console.log(`[GriftFilter] Calling worker (async) for: ${video.title}`);

      const webhookUrl = `${CONVEX_SITE_URL}/webhook/analysis-complete`;
      console.log(`[GriftFilter] Webhook URL: ${webhookUrl}`);

      const response = await fetch(`${WORKER_URL}/analyze-async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          videoId,
          title: video.title || "Unknown Title",
          transcript,
          skipVerifier,
          webhookUrl,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Worker request failed: ${response.status} - ${errorText}`);
      }

      const result = await response.json();

      if (!result.accepted) {
        throw new Error(result.error || "Worker did not accept the job");
      }

      console.log(`[GriftFilter] Worker accepted job for: ${video.title}`);
      console.log(`[GriftFilter] Results will be delivered via webhook`);

      // The actual completion will happen via webhook
      // Return success indicating the job was accepted by the worker
      return { success: true };
    } catch (error) {
      console.error(`[GriftFilter] Failed to submit analysis job:`, error);

      // Only mark as failed if we couldn't even submit to the worker
      // If the worker accepted the job, the webhook will handle success/failure
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        status: "failed",
        lastError: error instanceof Error ? error.message : "Unknown error",
      });

      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  },
});
