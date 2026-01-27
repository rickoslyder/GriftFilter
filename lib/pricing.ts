// Claude model pricing as of January 2025
// Prices in USD per 1 million tokens

export const MODEL_PRICING = {
  "claude-opus-4-5-20251101": {
    input: 15.0,
    output: 75.0,
    displayName: "Opus 4.5",
  },
  "claude-sonnet-4-5-20251101": {
    input: 3.0,
    output: 15.0,
    displayName: "Sonnet 4.5",
  },
  "claude-haiku-4-5-20251101": {
    input: 0.25,
    output: 1.25,
    displayName: "Haiku 4.5",
  },
  // Aliases used in config
  "opus": {
    input: 15.0,
    output: 75.0,
    displayName: "Opus 4.5",
  },
  "sonnet": {
    input: 3.0,
    output: 15.0,
    displayName: "Sonnet 4.5",
  },
  "haiku": {
    input: 0.25,
    output: 1.25,
    displayName: "Haiku 4.5",
  },
} as const;

export type ModelName = keyof typeof MODEL_PRICING;

export interface TokenUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Calculate the cost for a single model invocation
 */
export function calculateModelCost(usage: TokenUsage): number {
  const pricing = MODEL_PRICING[usage.model as ModelName];
  if (!pricing) {
    console.warn(`Unknown model pricing for: ${usage.model}`);
    return 0;
  }

  const inputCost = (usage.inputTokens / 1_000_000) * pricing.input;
  const outputCost = (usage.outputTokens / 1_000_000) * pricing.output;

  return inputCost + outputCost;
}

/**
 * Calculate total cost for multiple model invocations
 */
export function calculateTotalCost(usages: TokenUsage[]): number {
  return usages.reduce((total, usage) => total + calculateModelCost(usage), 0);
}

/**
 * Format cost for display
 */
export function formatCost(cost: number): string {
  if (cost < 0.01) {
    return `$${(cost * 100).toFixed(2)}c`;
  }
  return `$${cost.toFixed(2)}`;
}

/**
 * Format token count for display
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}K`;
  }
  return tokens.toString();
}
