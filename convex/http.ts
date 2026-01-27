import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";

const http = httpRouter();

// Webhook endpoint for receiving analysis results from the worker
http.route({
  path: "/webhook/analysis-complete",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // Authenticate webhook request
    const expectedSecret = process.env.WEBHOOK_SECRET;
    const authHeader = request.headers.get("Authorization");

    if (!expectedSecret) {
      console.error("[Webhook] WEBHOOK_SECRET not configured");
      return new Response(JSON.stringify({ error: "Server misconfigured" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (!authHeader || authHeader !== `Bearer ${expectedSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    try {
      const body = await request.json();

      // Validate the request has required fields
      const {
        videoId,
        success,
        error,
        criticOutput,
        extractorOutput,
        verifierOutput,
        finalDeceptionScore,
        finalSubstanceScore,
        finalNoveltyScore,
        finalRigorScore,
        // Cost & token tracking
        modelsUsed,
        totalTokensUsed,
        totalCost,
      } = body;

      if (!videoId) {
        return new Response(JSON.stringify({ error: "Missing videoId" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Verify video exists
      const video = await ctx.runQuery(internal.videos.getVideoInternal, {
        videoId: videoId as Id<"videos">
      });

      if (!video) {
        return new Response(JSON.stringify({ error: "Video not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Handle failure
      if (!success || !criticOutput) {
        console.error(`[Webhook] Analysis failed for ${videoId}: ${error}`);

        await ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId: videoId as Id<"videos">,
          status: "failed",
          lastError: error || "Analysis failed",
        });

        await ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId: videoId as Id<"videos">,
          status: "failed",
          errorMessage: error || "Analysis failed",
        });

        return new Response(JSON.stringify({ received: true, success: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      console.log(`[Webhook] Received successful analysis for ${videoId}`);
      console.log(`[Webhook] Scores - Deception: ${finalDeceptionScore}, Substance: ${finalSubstanceScore}`);

      // First batch: status update and analysis creation can run in parallel
      const [analysisId, _] = await Promise.all([
        ctx.runMutation(internal.analyses.createAnalysis, {
          videoId: videoId as Id<"videos">,
          overallTake: criticOutput.overall_take,
          misleadingPoints: JSON.stringify(criticOutput.misleading_points),
          validNuggetsRaw: JSON.stringify(criticOutput.valid_nuggets),
          hardPartsSkipped: JSON.stringify(criticOutput.hard_parts_skipped || []),
          deceptionScore: finalDeceptionScore ?? criticOutput.deception_score,
          substanceScore: finalSubstanceScore ?? criticOutput.substance_score,
          noveltyScore: finalNoveltyScore ?? criticOutput.novelty_score,
          rigorScore: finalRigorScore ?? criticOutput.rigor_score,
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
          // Cost & token tracking
          modelsUsed: modelsUsed ? JSON.stringify(modelsUsed) : undefined,
          totalTokensUsed,
          totalCost,
        }),
        ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId: videoId as Id<"videos">,
          currentStep: "indexing_nuggets",
        }),
      ]);

      // Second batch: nuggets creation (if applicable), final status updates can run in parallel
      const secondBatchPromises = [
        ctx.runMutation(internal.analysisJobs.updateStatus, {
          videoId: videoId as Id<"videos">,
          status: "completed",
        }),
        ctx.runMutation(internal.videos.updateVideoStatus, {
          videoId: videoId as Id<"videos">,
          status: "completed",
          analyzedAt: Date.now(),
        }),
      ];

      // Add nugget creation to second batch if applicable
      if (criticOutput.valid_nuggets?.length > 0) {
        // Sanitize nuggets: convert null to undefined for optional fields
        // and ensure all required fields have valid values
        const sanitizedNuggets = criticOutput.valid_nuggets.map((nugget: {
          insight?: string;
          quote?: string;
          timestamp?: string | null;
          conditions_when_true?: string;
          confidence?: number;
        }) => ({
          insight: nugget.insight || "",
          quote: nugget.quote || "",
          timestamp: nugget.timestamp ?? undefined, // Convert null to undefined
          conditions_when_true: nugget.conditions_when_true || "Context not specified",
          confidence: typeof nugget.confidence === "number" ? nugget.confidence : 0.5,
        }));

        // Sanitize extractor output if present
        const sanitizedExtractorOutput = extractorOutput
          ? {
              tools: (extractorOutput.tools_mentioned || []).map((t: {
                tool?: string;
                purpose?: string;
                alternatives?: string[];
                pricing?: string;
              }) => ({
                tool: t.tool || "",
                purpose: t.purpose || "",
                alternatives: t.alternatives || [],
                pricing: t.pricing || "Unknown",
              })),
              principles: (extractorOutput.key_principles || []).map((p: {
                principle?: string;
                explanation?: string;
                application?: string;
              }) => ({
                principle: p.principle || "",
                explanation: p.explanation || "",
                application: p.application || "",
              })),
            }
          : undefined;

        secondBatchPromises.push(
          ctx.runMutation(internal.nuggets.createNuggetsFromAnalysis, {
            videoId: videoId as Id<"videos">,
            analysisId,
            nuggets: sanitizedNuggets,
            extractorOutput: sanitizedExtractorOutput,
          })
        );
      }

      await Promise.all(secondBatchPromises);

      // Channel metrics update depends on updated video data
      const updatedVideo = await ctx.runQuery(internal.videos.getVideoInternal, {
        videoId: videoId as Id<"videos">
      });
      if (updatedVideo?.channelId) {
        await ctx.runMutation(internal.channels.updateChannelMetrics, {
          channelId: updatedVideo.channelId,
        });
      }

      console.log(`[Webhook] Analysis complete for: ${video.title}`);

      return new Response(JSON.stringify({ received: true, success: true, analysisId }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;
      console.error("[Webhook] Error processing analysis result:", errorMessage);
      if (errorStack) {
        console.error("[Webhook] Stack trace:", errorStack);
      }
      return new Response(JSON.stringify({
        error: "Internal server error",
        details: errorMessage,
      }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),
});

export default http;
