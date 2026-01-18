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

// Analysis request schema
const AnalysisRequestSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  transcript: z.string().min(50),
  skipVerifier: z.boolean().optional().default(false),
});

// Main analysis endpoint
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

app.listen(PORT, () => {
  console.log(`[Worker] Analysis worker running on port ${PORT}`);
});
