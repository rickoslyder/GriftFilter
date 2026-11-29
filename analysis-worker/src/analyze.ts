import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { griftFilterAgents } from "./agents.js";
import {
  createCriticCaptureSession,
  createExtractorCaptureSession,
  createVerifierCaptureSession,
} from "./analysis-tools.js";
import {
  DEFAULT_PIPELINE_TIMEOUT_MS,
  extractJson,
  coerceCriticOutput,
  coerceVerifierOutput,
  parseMarkdownVerifier,
  buildFallbackVerifierOutput,
  resolveFinalScores,
  runWithTimeout,
  type CriticOutput,
  type ExtractorOutput,
  type VerifierOutput,
  type AnalysisInput,
  type AnalysisResult,
} from "./core.js";

export type {
  CriticOutput,
  ExtractorOutput,
  VerifierOutput,
  AnalysisInput,
  AnalysisResult,
};

// Path to Claude Code CLI - explicitly set for Docker environment
const CLAUDE_CLI_PATH = process.env.CLAUDE_CLI_PATH || "/usr/local/bin/claude";

function throwIfAborted(controller: AbortController): void {
  if (controller.signal.aborted) {
    throw controller.signal.reason instanceof Error
      ? controller.signal.reason
      : new Error("Analysis pipeline aborted");
  }
}

async function runCritic(
  transcript: string,
  videoTitle: string,
  abortController: AbortController
): Promise<CriticOutput> {
  throwIfAborted(abortController);
  let result = "";
  console.log("[Critic] Starting analysis...");

  // Per-invocation isolated capture session (concurrency-safe)
  const session = createCriticCaptureSession();

  for await (const message of query({
    prompt: `Analyze this video transcript for GriftFilter.

VIDEO TITLE: ${videoTitle}

TRANSCRIPT:
${transcript}

After analyzing, call the submit_critic_analysis tool with your complete analysis.`,
    options: {
      pathToClaudeCodeExecutable: CLAUDE_CLI_PATH,
      abortController,
      allowedTools: ["Read", "Grep", "Glob"],
      agents: {
        "ruthless-critic": griftFilterAgents["ruthless-critic"],
      },
      mcpServers: {
        "griftfilter-critic": session.server,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 10,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  throwIfAborted(abortController);
  console.log("[Critic] Complete, raw output length:", result.length);

  const toolOutput = session.getCaptured();
  if (toolOutput) {
    console.log(
      `[Critic] Tool output captured - Deception: ${toolOutput.deception_score}, Substance: ${toolOutput.substance_score}`
    );
    return toolOutput;
  }

  console.log("[Critic] No tool output captured, falling back to JSON parsing");
  const rawParsed = extractJson<Record<string, unknown>>(result, "Critic");
  const coerced = coerceCriticOutput(rawParsed);
  console.log(
    `[Critic] Coerced output - Deception: ${coerced.deception_score}, Substance: ${coerced.substance_score}`
  );
  return coerced;
}

async function runExtractor(
  transcript: string,
  criticOutput: CriticOutput,
  abortController: AbortController
): Promise<ExtractorOutput> {
  throwIfAborted(abortController);
  let result = "";
  console.log("[Extractor] Starting extraction...");

  const session = createExtractorCaptureSession();

  const prompt = `Extract actionable content from this video transcript.

You have been provided with the Critic's analysis. Focus ONLY on the valid_nuggets they identified.

CRITIC'S VALID NUGGETS:
${JSON.stringify(criticOutput.valid_nuggets, null, 2)}

FULL TRANSCRIPT (for context):
${transcript}

After extracting, call the submit_extractor_output tool with your complete extraction.`;

  for await (const message of query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: CLAUDE_CLI_PATH,
      abortController,
      allowedTools: ["Read", "Grep"],
      agents: {
        extractor: griftFilterAgents["extractor"],
      },
      mcpServers: {
        "griftfilter-extractor": session.server,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 10,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  throwIfAborted(abortController);
  console.log("[Extractor] Complete, raw output length:", result.length);

  const toolOutput = session.getCaptured();
  if (toolOutput) {
    console.log(
      `[Extractor] Tool output captured - ${toolOutput.action_playbook.length} playbook steps`
    );
    return toolOutput;
  }

  console.log("[Extractor] No tool output captured, falling back to JSON parsing");
  return extractJson<ExtractorOutput>(result, "Extractor");
}

async function runVerifier(
  transcript: string,
  criticOutput: CriticOutput,
  extractorOutput: ExtractorOutput | null,
  abortController: AbortController
): Promise<VerifierOutput> {
  throwIfAborted(abortController);
  let result = "";
  console.log("[Verifier] Starting verification...");

  const session = createVerifierCaptureSession();

  const prompt = `Verify the analysis of this video transcript.

CRITIC'S OUTPUT:
${JSON.stringify(criticOutput, null, 2)}

${
  extractorOutput
    ? `EXTRACTOR'S OUTPUT:
${JSON.stringify(extractorOutput, null, 2)}`
    : "EXTRACTOR: Skipped (no valid nuggets found)"
}

ORIGINAL TRANSCRIPT:
${transcript}

After verifying, call the submit_verifier_output tool with your complete verification.`;

  for await (const message of query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: CLAUDE_CLI_PATH,
      abortController,
      allowedTools: ["Read", "Grep", "WebSearch", "WebFetch"],
      agents: {
        verifier: griftFilterAgents["verifier"],
      },
      mcpServers: {
        "griftfilter-verifier": session.server,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 15,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  throwIfAborted(abortController);
  console.log("[Verifier] Complete, raw output length:", result.length);

  const toolOutput = session.getCaptured();
  if (toolOutput) {
    console.log(
      `[Verifier] Tool output captured - Status: ${toolOutput.verification_status}, Adjusted scores: ${toolOutput.score_adjustments.adjusted_deception_score}/${toolOutput.score_adjustments.adjusted_substance_score}`
    );
    return toolOutput;
  }

  console.log("[Verifier] No tool output captured, falling back to JSON/markdown parsing");

  try {
    const rawParsed = extractJson<Record<string, unknown>>(result, "Verifier");
    const coerced = coerceVerifierOutput(rawParsed, criticOutput);
    console.log(
      `[Verifier] Coerced output - Status: ${coerced.verification_status}, Adjusted scores: ${coerced.score_adjustments.adjusted_deception_score}/${coerced.score_adjustments.adjusted_substance_score}`
    );
    return coerced;
  } catch (jsonError) {
    console.log("[Verifier] JSON parse failed, trying markdown fallback");
    const markdownResult = parseMarkdownVerifier(result, criticOutput);
    if (markdownResult) {
      console.log(
        `[Verifier] Markdown parse success - Adjusted scores: ${markdownResult.score_adjustments.adjusted_deception_score}/${markdownResult.score_adjustments.adjusted_substance_score}`
      );
      return markdownResult;
    }
    throw jsonError;
  }
}

/**
 * Main analysis pipeline - runs Critic -> Extractor -> Verifier
 * Bounded by a configurable overall timeout so hung agent runs cannot leak in-flight slots.
 */
export async function runAnalysisPipeline(input: AnalysisInput): Promise<AnalysisResult> {
  const {
    title,
    transcript,
    skipVerifier = false,
    timeoutMs = DEFAULT_PIPELINE_TIMEOUT_MS,
  } = input;

  return runWithTimeout(
    async (abortController) => {
      const criticOutput = await runCritic(transcript, title, abortController);
      if (!criticOutput || typeof criticOutput !== "object" || Array.isArray(criticOutput)) {
        throw new Error("Critic returned invalid output structure");
      }

      criticOutput.valid_nuggets = criticOutput.valid_nuggets || [];
      criticOutput.misleading_points = criticOutput.misleading_points || [];
      criticOutput.hard_parts_skipped = criticOutput.hard_parts_skipped || [];
      criticOutput.marketing_tactics_used = criticOutput.marketing_tactics_used || [];

      console.log(
        `[Pipeline] Critic scores - Deception: ${criticOutput.deception_score}, Substance: ${criticOutput.substance_score}`
      );

      throwIfAborted(abortController);

      let extractorOutput: ExtractorOutput | null = null;
      if (criticOutput.valid_nuggets.length > 0) {
        console.log(
          `[Pipeline] Found ${criticOutput.valid_nuggets.length} valid nuggets, running Extractor`
        );
        try {
          extractorOutput = await runExtractor(transcript, criticOutput, abortController);
        } catch (extractorError) {
          throwIfAborted(abortController);
          console.log(
            `[Pipeline] Extractor failed (non-fatal): ${extractorError instanceof Error ? extractorError.message : "Unknown error"}`
          );
        }
      } else {
        console.log("[Pipeline] No valid nuggets found, skipping Extractor");
      }

      throwIfAborted(abortController);

      let verifierOutput: VerifierOutput | null = null;
      if (!skipVerifier) {
        try {
          verifierOutput = await runVerifier(
            transcript,
            criticOutput,
            extractorOutput,
            abortController
          );
        } catch (verifierError) {
          throwIfAborted(abortController);
          console.log(
            `[Pipeline] Verifier failed, using Critic scores: ${verifierError instanceof Error ? verifierError.message : "Unknown error"}`
          );
          verifierOutput = buildFallbackVerifierOutput(criticOutput);
        }
      }

      throwIfAborted(abortController);

      const finalScores = resolveFinalScores(criticOutput, verifierOutput);

      return {
        criticOutput,
        extractorOutput,
        verifierOutput,
        ...finalScores,
      };
    },
    timeoutMs,
    "Analysis pipeline"
  );
}
