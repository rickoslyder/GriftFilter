import express from "express";
import { runAnalysisPipeline } from "./analyze.js";
import { z } from "zod";

const app = express();
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3001;

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "griftfilter-analysis-worker" });
});

// Analysis request schema (synchronous)
const AnalysisRequestSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  transcript: z.string().min(50),
  skipVerifier: z.boolean().optional().default(false),
});

// Async analysis request schema (with webhook callback)
const AsyncAnalysisRequestSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  transcript: z.string().min(50),
  skipVerifier: z.boolean().optional().default(false),
  webhookUrl: z.string().url(),
});

// Track active jobs to prevent duplicates
const activeJobs = new Set<string>();

// Main analysis endpoint (synchronous - kept for backwards compatibility)
app.post("/analyze", async (req, res) => {
  try {
    const parsed = AnalysisRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: "Invalid request",
        details: parsed.error.issues,
      });
    }

    const { videoId, title, transcript, skipVerifier } = parsed.data;

    console.log(`[Worker] Starting analysis for: ${title}`);
    const startTime = Date.now();

    const result = await runAnalysisPipeline({
      videoId,
      title,
      transcript,
      skipVerifier,
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[Worker] Analysis complete in ${duration}s`);

    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("[Worker] Analysis failed:", error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// Async analysis endpoint - returns immediately, calls webhook when done
app.post("/analyze-async", async (req, res) => {
  const parsed = AsyncAnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: "Invalid request",
      details: parsed.error.issues,
    });
  }

  const { videoId, title, transcript, skipVerifier, webhookUrl } = parsed.data;

  // Check if this job is already running
  if (activeJobs.has(videoId)) {
    console.log(`[Worker] Job already in progress for: ${videoId}`);
    return res.json({
      accepted: true,
      message: "Job already in progress",
      videoId,
    });
  }

  // Mark job as active
  activeJobs.add(videoId);

  console.log(`[Worker] Accepted async analysis for: ${title}`);
  console.log(`[Worker] Will callback to: ${webhookUrl}`);

  // Return immediately
  res.json({
    accepted: true,
    message: "Analysis started",
    videoId,
  });

  // Process asynchronously
  const startTime = Date.now();

  try {
    const result = await runAnalysisPipeline({
      videoId,
      title,
      transcript,
      skipVerifier,
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[Worker] Async analysis complete in ${duration}s`);

    // Send results to webhook
    const webhookPayload = {
      videoId,
      success: true,
      ...result,
    };

    console.log(`[Worker] Sending results to webhook for: ${videoId}`);

    const webhookSecret = process.env.WEBHOOK_SECRET;
    console.log(`[Worker] WEBHOOK_SECRET length: ${webhookSecret?.length || 0}, starts with: ${webhookSecret?.substring(0, 8) || 'EMPTY'}`);
    if (!webhookSecret) {
      console.error("[Worker] WEBHOOK_SECRET not configured - webhook call will fail");
    }

    const webhookResponse = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(webhookSecret && { Authorization: `Bearer ${webhookSecret}` }),
      },
      body: JSON.stringify(webhookPayload),
    });

    if (!webhookResponse.ok) {
      const errorText = await webhookResponse.text();
      console.error(`[Worker] Webhook call failed: ${webhookResponse.status} - ${errorText}`);
    } else {
      console.log(`[Worker] Webhook call successful for: ${videoId}`);
    }
  } catch (error) {
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.error(`[Worker] Async analysis failed after ${duration}s:`, error);

    // Send error to webhook
    try {
      const webhookSecret = process.env.WEBHOOK_SECRET;
      await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(webhookSecret && { Authorization: `Bearer ${webhookSecret}` }),
        },
        body: JSON.stringify({
          videoId,
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        }),
      });
    } catch (webhookError) {
      console.error(`[Worker] Failed to send error to webhook:`, webhookError);
    }
  } finally {
    // Remove from active jobs
    activeJobs.delete(videoId);
  }
});

app.listen(PORT, () => {
  console.log(`[Worker] Analysis worker running on port ${PORT}`);
});
