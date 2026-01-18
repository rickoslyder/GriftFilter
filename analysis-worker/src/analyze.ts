import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { griftFilterAgents } from "./agents.js";
import {
  createCriticMcpServer,
  createExtractorMcpServer,
  createVerifierMcpServer,
  getCapturedCriticOutput,
  getCapturedExtractorOutput,
  getCapturedVerifierOutput,
  clearCapturedOutputs,
} from "./analysis-tools.js";

// Path to Claude Code CLI - explicitly set for Docker environment
const CLAUDE_CLI_PATH = process.env.CLAUDE_CLI_PATH || "/usr/local/bin/claude";

/**
 * Extract and parse JSON from agent output
 * Handles markdown code blocks, explanatory text, and nested JSON
 */
function extractJson<T>(text: string, agentName: string): T {
  if (!text || text.trim().length === 0) {
    throw new Error(`${agentName} returned empty output`);
  }

  // Log first 500 chars for debugging
  console.log(`[${agentName}] Output preview:`, text.substring(0, 500));

  // Try to extract JSON from markdown code block first
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    try {
      return JSON.parse(codeBlockMatch[1].trim()) as T;
    } catch {
      console.log(`[${agentName}] Code block parse failed, trying other methods`);
    }
  }

  // Try to find the outermost JSON object
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    // Find the balanced JSON by counting braces
    let depth = 0;
    let start = -1;
    let end = -1;

    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (text[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }

    if (start !== -1 && end !== -1) {
      const jsonStr = text.substring(start, end);
      try {
        return JSON.parse(jsonStr) as T;
      } catch (e) {
        console.log(`[${agentName}] JSON parse error:`, e);
        console.log(`[${agentName}] Attempted to parse:`, jsonStr.substring(0, 200));
      }
    }
  }

  throw new Error(`${agentName} did not produce valid JSON output. Preview: ${text.substring(0, 200)}`);
}

/**
 * Coerce Critic output to expected schema
 * Handles alternative field names and nested structures the agent might use
 */
function coerceCriticOutput(raw: Record<string, unknown>): CriticOutput {
  // Handle nested overall_assessment structure
  const assessment = (raw.overall_assessment || raw.assessment || {}) as Record<string, unknown>;
  const redFlags = (raw.red_flags || raw.redFlags || {}) as Record<string, unknown>;
  const greenFlags = (raw.green_flags || raw.greenFlags || {}) as Record<string, unknown>;
  const detailedAnalysis = (raw.detailed_analysis || {}) as Record<string, unknown>;

  // Extract grift/deception score from multiple possible locations
  const extractDeceptionScore = (): number => {
    // Direct top-level
    if (typeof raw.deception_score === "number") return raw.deception_score;
    if (typeof raw.grift_score === "number") return raw.grift_score;
    // Nested in overall_assessment
    if (typeof assessment.grift_score === "number") return assessment.grift_score;
    if (typeof assessment.deception_score === "number") return assessment.deception_score;
    // Calculate from red_flags if they're numeric (0-10 scale each)
    if (typeof redFlags === "object" && redFlags !== null) {
      const flagValues = Object.values(redFlags).filter((v): v is number => typeof v === "number");
      if (flagValues.length > 0) {
        const avgFlag = flagValues.reduce((a, b) => a + b, 0) / flagValues.length;
        return Math.round(avgFlag * 10); // Convert 0-10 scale to 0-100
      }
    }
    return 0; // Default for genuinely non-deceptive content
  };

  // Extract substance score from multiple possible locations
  const extractSubstanceScore = (): number => {
    // Direct top-level
    if (typeof raw.substance_score === "number") return raw.substance_score;
    if (typeof raw.quality_score === "number") return raw.quality_score;
    // Nested in overall_assessment
    if (typeof assessment.substance_score === "number") return assessment.substance_score;
    if (typeof assessment.quality_score === "number") return assessment.quality_score;
    // Use confidence as a proxy for substance (numeric or string)
    const griftScore = typeof assessment.grift_score === "number" ? assessment.grift_score : 50;
    if (griftScore < 30) {
      // Low grift typically means high substance
      if (typeof assessment.confidence === "number") {
        return Math.round(50 + (assessment.confidence as number) * 5); // 50-100 range
      }
      // Handle string confidence values
      const confidenceStr = String(assessment.confidence || "").toLowerCase();
      if (confidenceStr === "high" || confidenceStr === "very high") return 85;
      if (confidenceStr === "medium") return 70;
      if (confidenceStr === "low") return 55;
      // Low grift but no confidence specified - assume moderate substance
      return 75;
    }
    // Calculate from green_flags if they're numeric (0-10 scale each)
    if (typeof greenFlags === "object" && greenFlags !== null) {
      const flagValues = Object.values(greenFlags).filter((v): v is number => typeof v === "number");
      if (flagValues.length > 0) {
        const avgFlag = flagValues.reduce((a, b) => a + b, 0) / flagValues.length;
        return Math.round(avgFlag * 10); // Convert 0-10 scale to 0-100
      }
    }
    // If we have valid_nuggets or insights, estimate substance from count
    const nuggets = Array.isArray(raw.valid_nuggets) ? raw.valid_nuggets :
      (Array.isArray(raw.insights) ? raw.insights : []);
    if (nuggets.length > 0) {
      return Math.min(90, 40 + nuggets.length * 10); // Base 40 + 10 per nugget, max 90
    }
    // Check category for educational content indicator
    const category = String(assessment.category || raw.category || "").toLowerCase();
    if (category.includes("educational") || category.includes("valuable") || category.includes("substantive")) {
      return 70; // Reasonable default for educational content
    }
    return 50; // Default middle value
  };

  // Extract overall take from multiple locations
  const extractOverallTake = (): string => {
    if (raw.overall_take) return String(raw.overall_take);
    if (assessment.quick_verdict) return String(assessment.quick_verdict);
    if (assessment.one_sentence_summary) return String(assessment.one_sentence_summary);
    if (assessment.key_reason) return String(assessment.key_reason);
    if (assessment.key_reasoning) return String(assessment.key_reasoning);
    if (assessment.summary) return String(assessment.summary);
    if (raw.summary) return String(raw.summary);
    if (raw.verdict) return String(raw.verdict);
    return "No assessment provided";
  };

  // Extract valid nuggets from multiple locations
  const extractValidNuggets = (): CriticOutput["valid_nuggets"] => {
    if (Array.isArray(raw.valid_nuggets) && raw.valid_nuggets.length > 0) return raw.valid_nuggets;
    if (Array.isArray(raw.insights) && raw.insights.length > 0) return raw.insights;
    // Check in detailed_analysis
    if (Array.isArray(detailedAnalysis.valid_nuggets)) return detailedAnalysis.valid_nuggets;
    if (Array.isArray(detailedAnalysis.green_flags)) {
      // Convert green_flags array to nuggets format
      return (detailedAnalysis.green_flags as Array<Record<string, unknown>>).map(f => ({
        insight: String(f.flag || f.insight || f.description || ""),
        quote: String(f.evidence || f.quote || ""),
        conditions_when_true: String(f.explanation || ""),
        confidence: typeof f.severity === "number" ? f.severity / 10 : 0.7
      }));
    }
    // Check for credibility_signals.verifiable_claims (common Critic output structure)
    const credibilitySignals = (raw.credibility_signals || {}) as Record<string, unknown>;
    if (Array.isArray(credibilitySignals.verifiable_claims) && credibilitySignals.verifiable_claims.length > 0) {
      return (credibilitySignals.verifiable_claims as Array<Record<string, unknown> | string>).map((c, i) => {
        if (typeof c === "string") {
          return {
            insight: c,
            quote: "",
            conditions_when_true: "Verifiable claim from content",
            confidence: 0.8
          };
        }
        return {
          insight: String(c.claim || c.insight || c.description || `Claim ${i + 1}`),
          quote: String(c.quote || c.evidence || c.source || ""),
          timestamp: c.timestamp as string | undefined,
          conditions_when_true: String(c.context || c.conditions || "Verifiable claim from content"),
          confidence: typeof c.confidence === "number" ? c.confidence : 0.8
        };
      });
    }
    return [];
  };

  return {
    overall_take: extractOverallTake(),
    misleading_points: Array.isArray(raw.misleading_points) ? raw.misleading_points :
      (Array.isArray(raw.key_claims) ? raw.key_claims.map((c: Record<string, unknown>) => ({
        claim: String(c.claim || ""),
        quote: String(c.quote || c.evidence || ""),
        timestamp: c.timestamp as string | undefined,
        why_misleading: String(c.why_misleading || c.evidence_of_manipulation || c.analysis || ""),
        what_would_make_it_true: String(c.what_would_make_it_true || "N/A"),
        severity: (c.severity as CriticOutput["misleading_points"][0]["severity"]) || "minor"
      })) : []),
    valid_nuggets: extractValidNuggets(),
    hard_parts_skipped: Array.isArray(raw.hard_parts_skipped) ? raw.hard_parts_skipped : [],
    marketing_tactics_used: Array.isArray(raw.marketing_tactics_used) ? raw.marketing_tactics_used :
      (Array.isArray(raw.marketing_tactics) ? raw.marketing_tactics : []),
    deception_score: extractDeceptionScore(),
    substance_score: extractSubstanceScore(),
    marketing_to_instruction_ratio: typeof raw.marketing_to_instruction_ratio === "number"
      ? raw.marketing_to_instruction_ratio : 0.5,
    one_line_roast: String(raw.one_line_roast || assessment.quick_verdict || raw.summary || "No roast available"),
  };
}

/**
 * Parse markdown-style Verifier output as fallback
 * Extracts score recommendations from bullet points like "- **Substance score should be 90**"
 */
function parseMarkdownVerifier(text: string, criticOutput: CriticOutput): VerifierOutput | null {
  // Check if this looks like markdown (starts with # or has ** bold markers)
  if (!text.includes("**") && !text.includes("#")) return null;

  console.log("[Verifier] Attempting markdown fallback parsing");

  // Extract suggested deception score
  const deceptionMatch = text.match(/[Dd]eception score should be (\d+)/);
  const substanceMatch = text.match(/[Ss]ubstance score should be (\d+)/);
  const griftMatch = text.match(/[Gg]rift score should be (\d+)/);

  const adjustedDeception = deceptionMatch ? parseInt(deceptionMatch[1], 10) :
    (griftMatch ? parseInt(griftMatch[1], 10) : criticOutput.deception_score);
  const adjustedSubstance = substanceMatch ? parseInt(substanceMatch[1], 10) : criticOutput.substance_score;

  // Extract fair take - usually comes after "Summary" or is the main paragraph
  let fairTake = "";
  const summaryMatch = text.match(/##?\s*Summary\s*\n\n?([^\n#]+)/);
  if (summaryMatch) {
    fairTake = summaryMatch[1].replace(/\*\*/g, "").trim();
  } else {
    // Use first non-header paragraph
    const paragraphs = text.split("\n").filter(l => l.trim() && !l.startsWith("#"));
    if (paragraphs.length > 0) {
      fairTake = paragraphs[0].replace(/\*\*/g, "").trim();
    }
  }

  // Determine if corrections were made
  const hasCorrections = adjustedDeception !== criticOutput.deception_score ||
    adjustedSubstance !== criticOutput.substance_score;

  console.log(`[Verifier] Markdown parse: Deception ${criticOutput.deception_score} -> ${adjustedDeception}, Substance ${criticOutput.substance_score} -> ${adjustedSubstance}`);

  return {
    verification_status: hasCorrections ? "passed_with_corrections" : "passed",
    critic_corrections: [],
    extractor_corrections: [],
    missed_context: [],
    factual_errors: [],
    score_adjustments: {
      original_deception_score: criticOutput.deception_score,
      adjusted_deception_score: adjustedDeception,
      adjustment_reason: hasCorrections ? "Verifier suggested score adjustments" : "No adjustment needed",
      original_substance_score: criticOutput.substance_score,
      adjusted_substance_score: adjustedSubstance,
    },
    fair_take: fairTake || "Analysis verified with corrections.",
    confidence: 0.75,
    needs_human_review: false,
  };
}

/**
 * Coerce Verifier output to expected schema
 */
function coerceVerifierOutput(raw: Record<string, unknown>, criticOutput: CriticOutput): VerifierOutput {
  const status = String(raw.verification_status || "passed").toLowerCase();
  const mappedStatus: VerifierOutput["verification_status"] =
    status.includes("pass") ? "passed" :
    status.includes("correction") ? "passed_with_corrections" : "needs_review";

  return {
    verification_status: mappedStatus,
    critic_corrections: Array.isArray(raw.critic_corrections) ? raw.critic_corrections : [],
    extractor_corrections: Array.isArray(raw.extractor_corrections) ? raw.extractor_corrections : [],
    missed_context: Array.isArray(raw.missed_context) ? raw.missed_context : [],
    factual_errors: Array.isArray(raw.factual_errors) ? raw.factual_errors : [],
    score_adjustments: typeof raw.score_adjustments === "object" && raw.score_adjustments !== null
      ? raw.score_adjustments as VerifierOutput["score_adjustments"]
      : {
          original_deception_score: criticOutput.deception_score,
          adjusted_deception_score: criticOutput.deception_score,
          adjustment_reason: "No adjustment needed",
          original_substance_score: criticOutput.substance_score,
          adjusted_substance_score: criticOutput.substance_score,
        },
    fair_take: String(raw.fair_take || raw.summary || raw.analysis_summary || "Analysis verified."),
    confidence: typeof raw.confidence === "number" ? raw.confidence :
      (raw.confidence === "very_high" ? 0.95 : raw.confidence === "high" ? 0.85 : 0.7),
    needs_human_review: Boolean(raw.needs_human_review),
    review_reason: raw.review_reason as string | undefined,
  };
}

// Type definitions for analysis outputs
export interface CriticOutput {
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

export interface ExtractorOutput {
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

export interface VerifierOutput {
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

export interface AnalysisInput {
  videoId: string;
  title: string;
  transcript: string;
  skipVerifier?: boolean;
}

export interface AnalysisResult {
  criticOutput: CriticOutput;
  extractorOutput: ExtractorOutput | null;
  verifierOutput: VerifierOutput | null;
  finalDeceptionScore: number;
  finalSubstanceScore: number;
}

/**
 * Run the Ruthless Critic subagent
 * Uses tool-based structured output with fallback to JSON parsing
 */
async function runCritic(transcript: string, videoTitle: string): Promise<CriticOutput> {
  let result = "";

  console.log("[Critic] Starting analysis...");

  // Clear any previous captured output
  clearCapturedOutputs();

  // Create the MCP server for the Critic tool
  const criticMcpServer = createCriticMcpServer();

  for await (const message of query({
    prompt: `Analyze this video transcript for GriftFilter.

VIDEO TITLE: ${videoTitle}

TRANSCRIPT:
${transcript}

After analyzing, call the submit_critic_analysis tool with your complete analysis.`,
    options: {
      pathToClaudeCodeExecutable: CLAUDE_CLI_PATH,
      allowedTools: ["Read", "Grep", "Glob"],
      agents: {
        "ruthless-critic": griftFilterAgents["ruthless-critic"],
      },
      mcpServers: {
        "griftfilter-critic": criticMcpServer,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 10,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  console.log("[Critic] Complete");
  console.log("[Critic] Raw output length:", result.length);

  // First, try to get the tool-captured output (preferred - guaranteed schema compliance)
  const toolOutput = getCapturedCriticOutput();
  if (toolOutput) {
    console.log(`[Critic] Tool output captured - Deception: ${toolOutput.deception_score}, Substance: ${toolOutput.substance_score}`);
    return toolOutput;
  }

  // Fallback: Parse JSON from result and coerce to expected schema
  console.log("[Critic] No tool output captured, falling back to JSON parsing");
  console.log("[Critic] Output preview:", result.substring(0, 500));
  const rawParsed = extractJson<Record<string, unknown>>(result, "Critic");
  const coerced = coerceCriticOutput(rawParsed);
  console.log(`[Critic] Coerced output - Deception: ${coerced.deception_score}, Substance: ${coerced.substance_score}`);
  return coerced;
}

/**
 * Run the Extractor subagent
 * Uses tool-based structured output with fallback to JSON parsing
 */
async function runExtractor(transcript: string, criticOutput: CriticOutput): Promise<ExtractorOutput> {
  let result = "";

  console.log("[Extractor] Starting extraction...");

  // Create the MCP server for the Extractor tool
  const extractorMcpServer = createExtractorMcpServer();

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
      allowedTools: ["Read", "Grep"],
      agents: {
        extractor: griftFilterAgents["extractor"],
      },
      mcpServers: {
        "griftfilter-extractor": extractorMcpServer,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 10,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  console.log("[Extractor] Complete");
  console.log("[Extractor] Raw output length:", result.length);

  // First, try to get the tool-captured output
  const toolOutput = getCapturedExtractorOutput();
  if (toolOutput) {
    console.log(`[Extractor] Tool output captured - ${toolOutput.action_playbook.length} playbook steps`);
    return toolOutput;
  }

  // Fallback: Parse JSON from result
  console.log("[Extractor] No tool output captured, falling back to JSON parsing");
  console.log("[Extractor] Output preview:", result.substring(0, 500));
  return extractJson<ExtractorOutput>(result, "Extractor");
}

/**
 * Run the Verifier subagent
 * Uses tool-based structured output with fallback to JSON/markdown parsing
 */
async function runVerifier(
  transcript: string,
  criticOutput: CriticOutput,
  extractorOutput: ExtractorOutput | null
): Promise<VerifierOutput> {
  let result = "";

  console.log("[Verifier] Starting verification...");

  // Create the MCP server for the Verifier tool
  const verifierMcpServer = createVerifierMcpServer();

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
      allowedTools: ["Read", "Grep", "WebSearch", "WebFetch"],
      agents: {
        verifier: griftFilterAgents["verifier"],
      },
      mcpServers: {
        "griftfilter-verifier": verifierMcpServer,
      },
      permissionMode: "bypassPermissions",
      maxTurns: 15,
    } satisfies Options,
  })) {
    if ("result" in message && message.result) {
      result = message.result;
    }
  }

  console.log("[Verifier] Complete");
  console.log("[Verifier] Raw output length:", result.length);

  // First, try to get the tool-captured output
  const toolOutput = getCapturedVerifierOutput();
  if (toolOutput) {
    console.log(`[Verifier] Tool output captured - Status: ${toolOutput.verification_status}, Adjusted scores: ${toolOutput.score_adjustments.adjusted_deception_score}/${toolOutput.score_adjustments.adjusted_substance_score}`);
    return toolOutput;
  }

  // Fallback: Try to parse JSON, then markdown
  console.log("[Verifier] No tool output captured, falling back to JSON/markdown parsing");
  console.log("[Verifier] Output preview:", result.substring(0, 500));

  try {
    const rawParsed = extractJson<Record<string, unknown>>(result, "Verifier");
    const coerced = coerceVerifierOutput(rawParsed, criticOutput);
    console.log(`[Verifier] Coerced output - Status: ${coerced.verification_status}, Adjusted scores: ${coerced.score_adjustments.adjusted_deception_score}/${coerced.score_adjustments.adjusted_substance_score}`);
    return coerced;
  } catch (jsonError) {
    // Try markdown fallback
    console.log("[Verifier] JSON parse failed, trying markdown fallback");
    const markdownResult = parseMarkdownVerifier(result, criticOutput);
    if (markdownResult) {
      console.log(`[Verifier] Markdown parse success - Adjusted scores: ${markdownResult.score_adjustments.adjusted_deception_score}/${markdownResult.score_adjustments.adjusted_substance_score}`);
      return markdownResult;
    }
    // If both fail, throw the original error
    throw jsonError;
  }
}

/**
 * Main analysis pipeline - runs Critic -> Extractor -> Verifier
 */
export async function runAnalysisPipeline(input: AnalysisInput): Promise<AnalysisResult> {
  const { title, transcript, skipVerifier = false } = input;

  // 1. Run Ruthless Critic
  const criticOutput = await runCritic(transcript, title);

  // Validate critic output structure
  if (!criticOutput || typeof criticOutput !== 'object') {
    throw new Error("Critic returned invalid output structure");
  }

  // Ensure arrays exist with defaults
  criticOutput.valid_nuggets = criticOutput.valid_nuggets || [];
  criticOutput.misleading_points = criticOutput.misleading_points || [];
  criticOutput.hard_parts_skipped = criticOutput.hard_parts_skipped || [];
  criticOutput.marketing_tactics_used = criticOutput.marketing_tactics_used || [];

  console.log(`[Pipeline] Critic scores - Deception: ${criticOutput.deception_score}, Substance: ${criticOutput.substance_score}`);

  // 2. Run Extractor (only if there are valid nuggets) - gracefully handle failures
  let extractorOutput: ExtractorOutput | null = null;
  if (criticOutput.valid_nuggets.length > 0) {
    console.log(`[Pipeline] Found ${criticOutput.valid_nuggets.length} valid nuggets, running Extractor`);
    try {
      extractorOutput = await runExtractor(transcript, criticOutput);
    } catch (extractorError) {
      console.log(`[Pipeline] Extractor failed (non-fatal): ${extractorError instanceof Error ? extractorError.message : "Unknown error"}`);
      // Continue with null extractor output - the critic's nuggets are still valuable
    }
  } else {
    console.log("[Pipeline] No valid nuggets found, skipping Extractor");
  }

  // 3. Run Verifier (unless skipped) - gracefully handle failures
  let verifierOutput: VerifierOutput | null = null;
  if (!skipVerifier) {
    try {
      verifierOutput = await runVerifier(transcript, criticOutput, extractorOutput);
    } catch (verifierError) {
      console.log(`[Pipeline] Verifier failed, using Critic scores: ${verifierError instanceof Error ? verifierError.message : "Unknown error"}`);
      // Create a default verifier output using critic's scores
      verifierOutput = {
        verification_status: "passed",
        critic_corrections: [],
        extractor_corrections: [],
        missed_context: [],
        factual_errors: [],
        score_adjustments: {
          original_deception_score: criticOutput.deception_score,
          adjusted_deception_score: criticOutput.deception_score,
          adjustment_reason: "Verifier unavailable - using Critic scores",
          original_substance_score: criticOutput.substance_score,
          adjusted_substance_score: criticOutput.substance_score,
        },
        fair_take: criticOutput.overall_take,
        confidence: 0.7,
        needs_human_review: true,
        review_reason: "Automated verification failed",
      };
    }
  }

  // 4. Calculate final scores (apply verifier adjustments if available)
  const finalDeceptionScore =
    verifierOutput?.score_adjustments.adjusted_deception_score ?? criticOutput.deception_score;
  const finalSubstanceScore =
    verifierOutput?.score_adjustments.adjusted_substance_score ?? criticOutput.substance_score;

  return {
    criticOutput,
    extractorOutput,
    verifierOutput,
    finalDeceptionScore,
    finalSubstanceScore,
  };
}
