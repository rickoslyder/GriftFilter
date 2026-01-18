// MCP Tool Definitions for GriftFilter Agent Structured Outputs
// Uses Claude Agent SDK's tool() function with Zod schemas for guaranteed output structure

import { z } from "zod";
import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import type { CriticOutput, ExtractorOutput, VerifierOutput } from "./analyze.js";

// ============================================================================
// ZOD SCHEMAS
// ============================================================================

/**
 * Schema for misleading points identified by the Critic
 */
const MisleadingPointSchema = z.object({
  claim: z.string().describe("What they claimed"),
  quote: z.string().describe("Exact quote from transcript"),
  timestamp: z.string().nullable().describe("MM:SS format or null if not available"),
  why_misleading: z.string().describe("Analysis of why this is misleading"),
  what_would_make_it_true: z.string().describe("Conditions where this might work"),
  severity: z.enum(["minor", "moderate", "major", "egregious"]).describe("How severe is this misleading claim"),
});

/**
 * Schema for valid insights/nuggets identified by the Critic
 */
const ValidNuggetSchema = z.object({
  insight: z.string().describe("The useful takeaway"),
  quote: z.string().describe("Supporting quote from transcript"),
  timestamp: z.string().nullable().describe("MM:SS format or null"),
  conditions_when_true: z.string().describe("When this actually works"),
  confidence: z.number().min(0).max(1).describe("Confidence level 0.0-1.0"),
});

/**
 * Schema for marketing tactics identified
 */
const MarketingTacticSchema = z.object({
  tactic: z.string().describe("Name of the marketing tactic"),
  example: z.string().describe("Quote showing this tactic in use"),
  effectiveness: z.string().describe("Why this tactic works"),
});

/**
 * Full Critic output schema
 */
export const CriticOutputSchema = z.object({
  overall_take: z.string().describe("3-6 sentences of brutal, quotable verdict"),
  misleading_points: z.array(MisleadingPointSchema).describe("Array of misleading claims with evidence"),
  valid_nuggets: z.array(ValidNuggetSchema).describe("Array of validated useful insights"),
  hard_parts_skipped: z.array(z.string()).describe("Things they conveniently didn't mention"),
  marketing_tactics_used: z.array(MarketingTacticSchema).describe("Marketing tactics identified"),
  deception_score: z.number().int().min(0).max(100).describe("0-100 deception score (90+ = pure grift, 0-9 = genuinely educational)"),
  substance_score: z.number().int().min(0).max(100).describe("0-100 substance score (how much actual useful content)"),
  marketing_to_instruction_ratio: z.number().min(0).max(1).describe("0.0-1.0 ratio of marketing to instruction"),
  one_line_roast: z.string().describe("Devastating one-liner summary"),
});

/**
 * Action playbook step schema for Extractor
 */
const ActionPlaybookStepSchema = z.object({
  step_number: z.number().int().min(1).describe("Step number in sequence"),
  action: z.string().describe("Specific action to take"),
  details: z.string().describe("How to do it"),
  tools_needed: z.array(z.string()).describe("Tools/software needed"),
  prerequisites: z.array(z.string()).describe("What you need before starting"),
  time_estimate: z.string().describe("Estimated time to complete"),
  cost_estimate: z.string().describe("Estimated cost if any"),
  failure_modes: z.array(z.string()).describe("Ways this could fail"),
  source_nugget_index: z.number().int().min(0).describe("Index of the source nugget from Critic"),
});

/**
 * Checklist schema for Extractor
 */
const ChecklistSchema = z.object({
  title: z.string().describe("Checklist title"),
  context: z.string().describe("When to use this checklist"),
  items: z.array(z.string()).describe("Checklist items"),
});

/**
 * Template schema for Extractor
 */
const TemplateSchema = z.object({
  title: z.string().describe("Template title"),
  type: z.enum(["email", "script", "outline", "framework"]).describe("Type of template"),
  template: z.string().describe("The template with [PLACEHOLDERS]"),
  personalization_required: z.array(z.string()).describe("What needs to be personalized"),
});

/**
 * Key principle schema for Extractor
 */
const KeyPrincipleSchema = z.object({
  principle: z.string().describe("The principle"),
  explanation: z.string().describe("Why it works"),
  application: z.string().describe("How to apply it"),
});

/**
 * Tool mentioned schema for Extractor
 */
const ToolMentionedSchema = z.object({
  tool: z.string().describe("Tool name"),
  purpose: z.string().describe("What it's used for"),
  alternatives: z.array(z.string()).describe("Alternative tools"),
  pricing: z.string().describe("Pricing info"),
});

/**
 * Time to value schema for Extractor
 */
const TimeToValueSchema = z.object({
  minimum_viable: z.string().describe("Minimum time to see results"),
  reasonable_expectation: z.string().describe("Realistic expectation"),
  expert_level: z.string().describe("Expert-level timeline"),
});

/**
 * Full Extractor output schema
 */
export const ExtractorOutputSchema = z.object({
  summary: z.string().describe("2-3 sentences of what useful content was in this video"),
  action_playbook: z.array(ActionPlaybookStepSchema).describe("Step-by-step action items"),
  checklists: z.array(ChecklistSchema).describe("Actionable checklists"),
  templates: z.array(TemplateSchema).describe("Reusable templates"),
  key_principles: z.array(KeyPrincipleSchema).describe("Core principles extracted"),
  tools_mentioned: z.array(ToolMentionedSchema).describe("Tools mentioned in the content"),
  what_to_ignore: z.array(z.string()).describe("Advice to skip and why"),
  time_to_value: TimeToValueSchema.describe("Time expectations"),
  who_this_is_for: z.array(z.string()).describe("Target audience"),
  who_this_is_NOT_for: z.array(z.string()).describe("Who should skip this"),
});

/**
 * Critic correction schema for Verifier
 */
const CriticCorrectionSchema = z.object({
  original_claim: z.string().describe("What the Critic said"),
  issue: z.string().describe("What's wrong with it"),
  correction: z.string().describe("The accurate version"),
  severity: z.enum(["minor", "moderate", "major"]).describe("Severity of the correction"),
});

/**
 * Extractor correction schema for Verifier
 */
const ExtractorCorrectionSchema = z.object({
  original_item: z.string().describe("Original item from Extractor"),
  issue: z.string().describe("What's wrong"),
  correction: z.string().describe("The correction"),
});

/**
 * Missed context schema for Verifier
 */
const MissedContextSchema = z.object({
  context: z.string().describe("What we missed"),
  impact: z.string().describe("How it changes assessment"),
  source: z.string().describe("Where in transcript"),
});

/**
 * Factual error schema for Verifier
 */
const FactualErrorSchema = z.object({
  claim: z.string().describe("The erroneous claim"),
  actual_fact: z.string().describe("The actual fact"),
  source: z.string().describe("Source of truth"),
});

/**
 * Score adjustments schema for Verifier
 */
const ScoreAdjustmentsSchema = z.object({
  original_deception_score: z.number().int().min(0).max(100).describe("Original deception score from Critic"),
  adjusted_deception_score: z.number().int().min(0).max(100).describe("Adjusted deception score"),
  adjustment_reason: z.string().describe("Why scores were adjusted"),
  original_substance_score: z.number().int().min(0).max(100).describe("Original substance score from Critic"),
  adjusted_substance_score: z.number().int().min(0).max(100).describe("Adjusted substance score"),
});

/**
 * Full Verifier output schema
 */
export const VerifierOutputSchema = z.object({
  verification_status: z.enum(["passed", "passed_with_corrections", "needs_review"]).describe("Verification outcome"),
  critic_corrections: z.array(CriticCorrectionSchema).describe("Corrections to Critic's analysis"),
  extractor_corrections: z.array(ExtractorCorrectionSchema).describe("Corrections to Extractor's output"),
  missed_context: z.array(MissedContextSchema).describe("Context that was missed"),
  factual_errors: z.array(FactualErrorSchema).describe("Factual errors found"),
  score_adjustments: ScoreAdjustmentsSchema.describe("Score adjustments if needed"),
  fair_take: z.string().describe("Balanced 3-4 sentence summary for public display"),
  confidence: z.number().min(0).max(1).describe("Confidence in this verification 0.0-1.0"),
  needs_human_review: z.boolean().describe("Whether human review is needed"),
  review_reason: z.string().nullable().describe("Reason for human review if needed"),
});

// ============================================================================
// TOOL RESULT STORAGE
// ============================================================================

// Store captured tool results for retrieval by the pipeline
let capturedCriticOutput: CriticOutput | null = null;
let capturedExtractorOutput: ExtractorOutput | null = null;
let capturedVerifierOutput: VerifierOutput | null = null;

export function getCapturedCriticOutput(): CriticOutput | null {
  const result = capturedCriticOutput;
  capturedCriticOutput = null; // Clear after retrieval
  return result;
}

export function getCapturedExtractorOutput(): ExtractorOutput | null {
  const result = capturedExtractorOutput;
  capturedExtractorOutput = null;
  return result;
}

export function getCapturedVerifierOutput(): VerifierOutput | null {
  const result = capturedVerifierOutput;
  capturedVerifierOutput = null;
  return result;
}

export function clearCapturedOutputs(): void {
  capturedCriticOutput = null;
  capturedExtractorOutput = null;
  capturedVerifierOutput = null;
}

// ============================================================================
// MCP TOOL DEFINITIONS
// ============================================================================

/**
 * Tool for Critic to submit its structured analysis
 */
const submitCriticAnalysisTool = tool(
  "submit_critic_analysis",
  "Submit the Ruthless Critic's structured analysis of the video transcript. Call this tool with your complete analysis after analyzing the transcript.",
  {
    overall_take: CriticOutputSchema.shape.overall_take,
    misleading_points: CriticOutputSchema.shape.misleading_points,
    valid_nuggets: CriticOutputSchema.shape.valid_nuggets,
    hard_parts_skipped: CriticOutputSchema.shape.hard_parts_skipped,
    marketing_tactics_used: CriticOutputSchema.shape.marketing_tactics_used,
    deception_score: CriticOutputSchema.shape.deception_score,
    substance_score: CriticOutputSchema.shape.substance_score,
    marketing_to_instruction_ratio: CriticOutputSchema.shape.marketing_to_instruction_ratio,
    one_line_roast: CriticOutputSchema.shape.one_line_roast,
  },
  async (args) => {
    // Capture the structured output
    capturedCriticOutput = args as CriticOutput;
    console.log(`[Tool] Critic analysis captured - Deception: ${args.deception_score}, Substance: ${args.substance_score}`);
    return {
      content: [{ type: "text", text: "Analysis submitted successfully." }],
    };
  }
);

/**
 * Tool for Extractor to submit its structured output
 */
const submitExtractorOutputTool = tool(
  "submit_extractor_output",
  "Submit the Extractor's structured actionable content. Call this tool with your complete extraction after processing the Critic's valid nuggets.",
  {
    summary: ExtractorOutputSchema.shape.summary,
    action_playbook: ExtractorOutputSchema.shape.action_playbook,
    checklists: ExtractorOutputSchema.shape.checklists,
    templates: ExtractorOutputSchema.shape.templates,
    key_principles: ExtractorOutputSchema.shape.key_principles,
    tools_mentioned: ExtractorOutputSchema.shape.tools_mentioned,
    what_to_ignore: ExtractorOutputSchema.shape.what_to_ignore,
    time_to_value: ExtractorOutputSchema.shape.time_to_value,
    who_this_is_for: ExtractorOutputSchema.shape.who_this_is_for,
    who_this_is_NOT_for: ExtractorOutputSchema.shape.who_this_is_NOT_for,
  },
  async (args) => {
    capturedExtractorOutput = args as ExtractorOutput;
    console.log(`[Tool] Extractor output captured - ${args.action_playbook.length} playbook steps`);
    return {
      content: [{ type: "text", text: "Extraction submitted successfully." }],
    };
  }
);

/**
 * Tool for Verifier to submit its structured verification
 */
const submitVerifierOutputTool = tool(
  "submit_verifier_output",
  "Submit the Verifier's structured verification results. Call this tool with your complete verification after checking the Critic and Extractor outputs.",
  {
    verification_status: VerifierOutputSchema.shape.verification_status,
    critic_corrections: VerifierOutputSchema.shape.critic_corrections,
    extractor_corrections: VerifierOutputSchema.shape.extractor_corrections,
    missed_context: VerifierOutputSchema.shape.missed_context,
    factual_errors: VerifierOutputSchema.shape.factual_errors,
    score_adjustments: VerifierOutputSchema.shape.score_adjustments,
    fair_take: VerifierOutputSchema.shape.fair_take,
    confidence: VerifierOutputSchema.shape.confidence,
    needs_human_review: VerifierOutputSchema.shape.needs_human_review,
    review_reason: VerifierOutputSchema.shape.review_reason,
  },
  async (args) => {
    capturedVerifierOutput = args as VerifierOutput;
    console.log(`[Tool] Verifier output captured - Status: ${args.verification_status}`);
    return {
      content: [{ type: "text", text: "Verification submitted successfully." }],
    };
  }
);

// ============================================================================
// MCP SERVER CREATION
// ============================================================================

/**
 * Create MCP server for Critic agent
 */
export function createCriticMcpServer() {
  return createSdkMcpServer({
    name: "griftfilter-critic",
    version: "1.0.0",
    tools: [submitCriticAnalysisTool],
  });
}

/**
 * Create MCP server for Extractor agent
 */
export function createExtractorMcpServer() {
  return createSdkMcpServer({
    name: "griftfilter-extractor",
    version: "1.0.0",
    tools: [submitExtractorOutputTool],
  });
}

/**
 * Create MCP server for Verifier agent
 */
export function createVerifierMcpServer() {
  return createSdkMcpServer({
    name: "griftfilter-verifier",
    version: "1.0.0",
    tools: [submitVerifierOutputTool],
  });
}
