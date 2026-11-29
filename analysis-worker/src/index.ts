import express from "express";
import { z } from "zod";
import { runAnalysisPipeline } from "./analyze.js";
import {
  DEFAULT_IN_FLIGHT_TTL_MS,
  DEFAULT_PIPELINE_TIMEOUT_MS,
  InFlightJobRegistry,
  deliverWebhookWithRetry,
  parsePositiveTimeoutMs,
} from "./core.js";

const app = express();
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3001;
const IN_FLIGHT_TTL_MS = parsePositiveTimeoutMs(
  process.env.IN_FLIGHT_TTL_MS,
  DEFAULT_IN_FLIGHT_TTL_MS
);
const PIPELINE_TIMEOUT_MS = parsePositiveTimeoutMs(
  process.env.ANALYSIS_PIPELINE_TIMEOUT_MS,
  DEFAULT_PIPELINE_TIMEOUT_MS
);

const AnalysisRequestSchema = z.object({
  videoId: z.string().min(1),
  title: z.string(),
  transcript: z.string().min(50),
  skipVerifier: z.boolean().optional().default(false),
});

const AsyncAnalysisRequestSchema = z.object({
  videoId: z.string().min(1),
  title: z.string(),
  transcript: z.string().min(50),
  skipVerifier: z.boolean().optional().default(false),
  webhookUrl: z.string().url(),
  runGeneration: z.number().int().nonnegative().optional(),
});

// Unified in-flight deduplication registry shared across sync and async routes
const inFlightJobs = new InFlightJobRegistry({ ttlMs: IN_FLIGHT_TTL_MS });

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "griftfilter-analysis-worker",
    activeJobs: inFlightJobs.size,
  });
});

// Synchronous analysis endpoint (backwards compatibility)
app.post("/analyze", async (req, res) => {
  const parsed = AnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: "Invalid request",
      details: parsed.error.issues,
    });
  }

  const { videoId, title, transcript, skipVerifier } = parsed.data;

  const acquisition = inFlightJobs.acquire(videoId);
  if (acquisition.outcome !== "acquired") {
    return res.status(409).json({
      success: false,
      error: "Analysis already in progress for this video",
      videoId,
    });
  }

  console.log(`[Worker] Starting sync analysis for: ${title}`);
  const startTime = Date.now();

  try {
    const result = await runAnalysisPipeline({
      videoId,
      title,
      transcript,
      skipVerifier,
      timeoutMs: PIPELINE_TIMEOUT_MS,
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[Worker] Sync analysis complete in ${duration}s`);

    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("[Worker] Sync analysis failed:", error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  } finally {
    inFlightJobs.release(videoId, undefined, acquisition.leaseId);
  }
});

// Async analysis endpoint - returns immediately, delivers result to webhook with bounded retries
app.post("/analyze-async", async (req, res) => {
  const parsed = AsyncAnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: "Invalid request",
      details: parsed.error.issues,
    });
  }

  const { videoId, title, transcript, skipVerifier, webhookUrl, runGeneration } = parsed.data;

  const acquisition = inFlightJobs.acquire(videoId, runGeneration);
  if (acquisition.outcome === "duplicate_same_generation") {
    console.log(
      `[Worker] Duplicate dispatch for ${videoId} (gen=${runGeneration ?? "legacy"}) - already in progress`
    );
    return res.status(200).json({
      accepted: true,
      message: "Job already in progress",
      videoId,
    });
  }

  if (acquisition.outcome === "conflict_different_generation") {
    console.warn(
      `[Worker] Rejecting gen=${runGeneration ?? "legacy"} for ${videoId}: ` +
        `previous gen=${acquisition.existing.runGeneration ?? "legacy"} still in progress`
    );
    return res.status(409).json({
      accepted: false,
      error: "Previous run generation still in progress",
      videoId,
    });
  }

  if (acquisition.supersededPrevious) {
    console.warn(
      `[Worker] Superseded stale in-flight slot for ${videoId} with gen=${runGeneration ?? "legacy"}`
    );
  }

  console.log(
    `[Worker] Accepted async analysis for: ${title} (gen=${runGeneration ?? "legacy"})`
  );

  res.json({
    accepted: true,
    message: "Analysis started",
    videoId,
  });

  const startTime = Date.now();
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("[Worker] WEBHOOK_SECRET not configured - webhook delivery may fail auth");
  }

  try {
    const result = await runAnalysisPipeline({
      videoId,
      title,
      transcript,
      skipVerifier,
      timeoutMs: PIPELINE_TIMEOUT_MS,
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[Worker] Async analysis complete in ${duration}s`);

    const delivery = await deliverWebhookWithRetry(
      webhookUrl,
      {
        videoId,
        success: true,
        ...(runGeneration !== undefined ? { runGeneration } : {}),
        ...result,
      },
      { webhookSecret }
    );

    if (!delivery.delivered) {
      console.error(
        `[Worker] Webhook delivery failed after ${delivery.attempts} attempts for ${videoId}: ${delivery.lastError}`
      );
    } else {
      console.log(
        `[Worker] Webhook delivered for ${videoId} (attempts=${delivery.attempts})`
      );
    }
  } catch (error) {
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.error(`[Worker] Async analysis failed after ${duration}s:`, error);

    const delivery = await deliverWebhookWithRetry(
      webhookUrl,
      {
        videoId,
        success: false,
        ...(runGeneration !== undefined ? { runGeneration } : {}),
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { webhookSecret }
    );

    if (!delivery.delivered) {
      console.error(
        `[Worker] Error webhook delivery failed after ${delivery.attempts} attempts for ${videoId}: ${delivery.lastError}`
      );
    }
  } finally {
    inFlightJobs.release(videoId, runGeneration, acquisition.leaseId);
  }
});

app.listen(PORT, () => {
  console.log(`[Worker] Analysis worker running on port ${PORT}`);
});
