"use node";
// Main analysis orchestration - calls external worker service

import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";

// Worker service URL
const WORKER_URL = process.env.ANALYSIS_WORKER_URL || "https://griftfilter-worker.rbnk.uk";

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

      // 2. Call external worker service
      console.log(`[GriftFilter] Calling worker for: ${video.title}`);

      const response = await fetch(`${WORKER_URL}/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          videoId,
          title: video.title || "Unknown Title",
          transcript,
          skipVerifier,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Worker request failed: ${response.status} - ${errorText}`);
      }

      const result: WorkerResponse = await response.json();

      if (!result.success || !result.criticOutput) {
        throw new Error(result.error || "Worker returned unsuccessful response");
      }

      const { criticOutput, extractorOutput, verifierOutput, finalDeceptionScore, finalSubstanceScore } = result;

      // 3. Update job status
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        currentStep: "indexing_nuggets",
      });

      // 4. Store analysis results
      const analysisId = await ctx.runMutation(internal.analyses.createAnalysis, {
        videoId,
        overallTake: criticOutput.overall_take,
        misleadingPoints: JSON.stringify(criticOutput.misleading_points),
        validNuggetsRaw: JSON.stringify(criticOutput.valid_nuggets),
        hardPartsSkipped: JSON.stringify(criticOutput.hard_parts_skipped),
        deceptionScore: finalDeceptionScore ?? criticOutput.deception_score,
        substanceScore: finalSubstanceScore ?? criticOutput.substance_score,
        marketingRatio: criticOutput.marketing_to_instruction_ratio,
        actionPlaybook: extractorOutput ? JSON.stringify(extractorOutput.action_playbook) : undefined,
        checklists: extractorOutput ? JSON.stringify(extractorOutput.checklists) : undefined,
        templates: extractorOutput ? JSON.stringify(extractorOutput.templates) : undefined,
        whatToIgnore: extractorOutput ? JSON.stringify(extractorOutput.what_to_ignore) : undefined,
        verifierCorrections: verifierOutput
          ? JSON.stringify({
              critic_corrections: verifierOutput.critic_corrections,
              extractor_corrections: verifierOutput.extractor_corrections,
              missed_context: verifierOutput.missed_context,
            })
          : undefined,
        fairTake: verifierOutput?.fair_take,
      });

      // 5. Create nugget records for vector indexing
      if (criticOutput.valid_nuggets.length > 0) {
        await ctx.runMutation(internal.nuggets.createNuggetsFromAnalysis, {
          videoId,
          analysisId,
          nuggets: criticOutput.valid_nuggets,
          extractorOutput: extractorOutput
            ? {
                tools: extractorOutput.tools_mentioned,
                principles: extractorOutput.key_principles,
              }
            : undefined,
        });
      }

      // 6. Update job as completed
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        status: "completed",
      });

      // 7. Update video status
      await ctx.runMutation(internal.videos.updateVideoStatus, {
        videoId,
        status: "completed",
        analyzedAt: Date.now(),
      });

      console.log(`[GriftFilter] Analysis complete for: ${video.title}`);
      console.log(`[GriftFilter] Deception: ${finalDeceptionScore}, Substance: ${finalSubstanceScore}`);

      return { success: true, analysisId };
    } catch (error) {
      console.error(`[GriftFilter] Analysis failed:`, error);

      // Update job as failed
      await ctx.runMutation(internal.analysisJobs.updateStatus, {
        videoId,
        status: "failed",
        lastError: error instanceof Error ? error.message : "Unknown error",
      });

      // Update video status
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
