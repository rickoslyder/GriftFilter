import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  constantTimeEqual,
  parseWebhookRunGeneration,
  sanitizeWebhookNuggets,
  sanitizeWebhookExtractorOutput,
} from "./domain/analysisLifecycle";
import { clampScore } from "./domain/scoring";

const http = httpRouter();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function filterRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function filterStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item) => item !== null && item !== undefined).map((item) => String(item))
    : [];
}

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

      const parsedRunGen = parseWebhookRunGeneration(body);
      if (!parsedRunGen.valid) {
        return jsonResponse({ error: parsedRunGen.error }, 400);
      }
      const runGeneration = parsedRunGen.value;
      const success = Boolean(body.success);
      const errorText = typeof body.error === "string" ? body.error : undefined;

      // Normalize and verify video ID via Convex db.normalizeId (never throw 500 on malformed IDs)
      const resolved = await ctx.runQuery(internal.videos.resolveVideoByRawIdInternal, {
        rawVideoId,
      });
      if (!resolved.validId) {
        return jsonResponse({ error: "Invalid videoId format" }, 400);
      }
      if (!resolved.video) {
        return jsonResponse({ error: "Video not found" }, 404);
      }
      const { videoId, video } = resolved;

      const criticOutput =
        body.criticOutput && typeof body.criticOutput === "object" && !Array.isArray(body.criticOutput)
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
        body.extractorOutput &&
        typeof body.extractorOutput === "object" &&
        !Array.isArray(body.extractorOutput)
          ? (body.extractorOutput as Record<string, unknown>)
          : null;
      const verifierOutput =
        body.verifierOutput &&
        typeof body.verifierOutput === "object" &&
        !Array.isArray(body.verifierOutput)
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
      const sanitizedExtractorOutput = sanitizeWebhookExtractorOutput(extractorOutput);

      // Single atomic commit: analysis + nuggets + job/video completion (+ scheduled channel metrics)
      const commitResult = await ctx.runMutation(
        internal.analysisJobs.completeAnalysisRun,
        {
          videoId,
          runGeneration,
          overallTake:
            typeof criticOutput.overall_take === "string"
              ? criticOutput.overall_take
              : "No assessment provided",
          misleadingPoints: JSON.stringify(filterRecords(criticOutput.misleading_points)),
          validNuggetsRaw: JSON.stringify(filterRecords(criticOutput.valid_nuggets)),
          hardPartsSkipped: JSON.stringify(filterStrings(criticOutput.hard_parts_skipped)),
          deceptionScore: finalDeceptionScore,
          substanceScore: finalSubstanceScore,
          noveltyScore: rawNovelty !== undefined ? clampScore(rawNovelty) : undefined,
          rigorScore: rawRigor !== undefined ? clampScore(rawRigor) : undefined,
          marketingRatio:
            typeof criticOutput.marketing_to_instruction_ratio === "number"
              ? criticOutput.marketing_to_instruction_ratio
              : undefined,
          actionPlaybook: extractorOutput
            ? JSON.stringify(filterRecords(extractorOutput.action_playbook))
            : undefined,
          checklists: extractorOutput
            ? JSON.stringify(filterRecords(extractorOutput.checklists))
            : undefined,
          templates: extractorOutput
            ? JSON.stringify(filterRecords(extractorOutput.templates))
            : undefined,
          whatToIgnore: extractorOutput
            ? JSON.stringify(filterStrings(extractorOutput.what_to_ignore))
            : undefined,
          verifierCorrections: verifierOutput
            ? JSON.stringify({
                critic_corrections: filterRecords(verifierOutput.critic_corrections),
                extractor_corrections: filterRecords(verifierOutput.extractor_corrections),
                missed_context: filterRecords(verifierOutput.missed_context),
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
        },
        500
      );
    }
  }),
});

export default http;
