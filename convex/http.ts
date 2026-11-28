import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  constantTimeEqual,
  sanitizeWebhookNuggets,
  sanitizeWebhookExtractorOutput,
} from "./domain/analysisLifecycle";
import { clampScore } from "./domain/scoring";

const http = httpRouter();

function jsonResponse(payload: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Webhook endpoint for receiving analysis results from the worker
http.route({
  path: "/webhook/analysis-complete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // Authenticate webhook request using constant-time comparison
    const expectedSecret = process.env.WEBHOOK_SECRET;
    const authHeader = request.headers.get("Authorization");

    if (!expectedSecret) {
      console.error("[Webhook] WEBHOOK_SECRET not configured");
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    if (!authHeader || !constantTimeEqual(authHeader, `Bearer ${expectedSecret}`)) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse({ error: "Invalid JSON body" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Malformed JSON body" }, 400);
    }

    try {
      const rawVideoId = body.videoId;
      if (typeof rawVideoId !== "string" || rawVideoId.length === 0) {
        return jsonResponse({ error: "Missing videoId" }, 400);
      }
      const videoId = rawVideoId as Id<"videos">;
      const runGeneration =
        typeof body.runGeneration === "number" && Number.isFinite(body.runGeneration)
          ? body.runGeneration
          : undefined;
      const success = Boolean(body.success);
      const errorText = typeof body.error === "string" ? body.error : undefined;

      // Verify video exists
      const video = await ctx.runQuery(internal.videos.getVideoInternal, { videoId });
      if (!video) {
        return jsonResponse({ error: "Video not found" }, 404);
      }

      const criticOutput =
        body.criticOutput && typeof body.criticOutput === "object"
          ? (body.criticOutput as Record<string, unknown>)
          : null;

      // Handle failure atomically (guarded against stale runGeneration and completed videos)
      if (!success || !criticOutput) {
        console.error(`[Webhook] Analysis failed for ${videoId}: ${errorText}`);

        const result = await ctx.runMutation(internal.analysisJobs.failAnalysisRun, {
          videoId,
          errorMessage: errorText || "Analysis failed",
          runGeneration,
        });

        return jsonResponse(
          {
            received: true,
            success: false,
            status: result.status,
          },
          200
        );
      }

      const extractorOutput =
        body.extractorOutput && typeof body.extractorOutput === "object"
          ? (body.extractorOutput as Record<string, unknown>)
          : null;
      const verifierOutput =
        body.verifierOutput && typeof body.verifierOutput === "object"
          ? (body.verifierOutput as Record<string, unknown>)
          : null;

      const finalDeceptionScore = clampScore(
        typeof body.finalDeceptionScore === "number"
          ? body.finalDeceptionScore
          : typeof criticOutput.deception_score === "number"
            ? criticOutput.deception_score
            : 0
      );
      const finalSubstanceScore = clampScore(
        typeof body.finalSubstanceScore === "number"
          ? body.finalSubstanceScore
          : typeof criticOutput.substance_score === "number"
            ? criticOutput.substance_score
            : 0
      );
      const rawNovelty =
        typeof body.finalNoveltyScore === "number"
          ? body.finalNoveltyScore
          : typeof criticOutput.novelty_score === "number"
            ? criticOutput.novelty_score
            : undefined;
      const rawRigor =
        typeof body.finalRigorScore === "number"
          ? body.finalRigorScore
          : typeof criticOutput.rigor_score === "number"
            ? criticOutput.rigor_score
            : undefined;

      console.log(
        `[Webhook] Received analysis for ${videoId} (gen=${runGeneration ?? "legacy"}) ` +
          `Deception=${finalDeceptionScore}, Substance=${finalSubstanceScore}`
      );

      const sanitizedNuggets = sanitizeWebhookNuggets(
        Array.isArray(criticOutput.valid_nuggets) ? criticOutput.valid_nuggets : []
      );
      const sanitizedExtractorOutput = sanitizeWebhookExtractorOutput(
        extractorOutput as {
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
        } | null
      );

      // Single atomic commit: analysis + nuggets + job/video completion + channel metrics
      const commitResult = await ctx.runMutation(
        internal.analysisJobs.completeAnalysisRun,
        {
          videoId,
          runGeneration,
          overallTake:
            typeof criticOutput.overall_take === "string"
              ? criticOutput.overall_take
              : "No assessment provided",
          misleadingPoints: JSON.stringify(
            Array.isArray(criticOutput.misleading_points) ? criticOutput.misleading_points : []
          ),
          validNuggetsRaw: JSON.stringify(
            Array.isArray(criticOutput.valid_nuggets) ? criticOutput.valid_nuggets : []
          ),
          hardPartsSkipped: JSON.stringify(
            Array.isArray(criticOutput.hard_parts_skipped) ? criticOutput.hard_parts_skipped : []
          ),
          deceptionScore: finalDeceptionScore,
          substanceScore: finalSubstanceScore,
          noveltyScore: rawNovelty !== undefined ? clampScore(rawNovelty) : undefined,
          rigorScore: rawRigor !== undefined ? clampScore(rawRigor) : undefined,
          marketingRatio:
            typeof criticOutput.marketing_to_instruction_ratio === "number"
              ? criticOutput.marketing_to_instruction_ratio
              : undefined,
          actionPlaybook: extractorOutput
            ? JSON.stringify(extractorOutput.action_playbook ?? [])
            : undefined,
          checklists: extractorOutput
            ? JSON.stringify(extractorOutput.checklists ?? [])
            : undefined,
          templates: extractorOutput
            ? JSON.stringify(extractorOutput.templates ?? [])
            : undefined,
          whatToIgnore: extractorOutput
            ? JSON.stringify(extractorOutput.what_to_ignore ?? [])
            : undefined,
          verifierCorrections: verifierOutput
            ? JSON.stringify({
                critic_corrections: verifierOutput.critic_corrections ?? [],
                extractor_corrections: verifierOutput.extractor_corrections ?? [],
                missed_context: verifierOutput.missed_context ?? [],
              })
            : undefined,
          fairTake:
            verifierOutput && typeof verifierOutput.fair_take === "string"
              ? verifierOutput.fair_take
              : undefined,
          modelsUsed: body.modelsUsed ? JSON.stringify(body.modelsUsed) : undefined,
          totalTokensUsed:
            typeof body.totalTokensUsed === "number" ? body.totalTokensUsed : undefined,
          totalCost: typeof body.totalCost === "number" ? body.totalCost : undefined,
          nuggets: sanitizedNuggets,
          extractorOutput: sanitizedExtractorOutput,
        }
      );

      if (commitResult.status === "not_found") {
        return jsonResponse({ error: "Video not found" }, 404);
      }

      console.log(
        `[Webhook] Commit result for ${video.title}: ${commitResult.status}`
      );

      return jsonResponse(
        {
          received: true,
          success: commitResult.status === "committed" || commitResult.status === "already_completed",
          status: commitResult.status,
          ...("analysisId" in commitResult && commitResult.analysisId
            ? { analysisId: commitResult.analysisId }
            : {}),
        },
        200
      );
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;
      console.error("[Webhook] Error processing analysis result:", errorMessage);
      if (errorStack) {
        console.error("[Webhook] Stack trace:", errorStack);
      }
      return jsonResponse(
        {
          error: "Internal server error",
          details: errorMessage,
        },
        500
      );
    }
  }),
});

export default http;
