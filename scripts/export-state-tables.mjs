#!/usr/bin/env node
/**
 * Exports finite state-machine transition tables and scoring classification matrices
 * directly from production TypeScript sources into formal/lean/GriftFilter/GeneratedTables.lean.
 *
 * Usage:
 *   node --import ./scripts/ts-resolve-hook.mjs scripts/export-state-tables.mjs
 *   node --import ./scripts/ts-resolve-hook.mjs scripts/export-state-tables.mjs --check
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { JOB_TRANSITION_TABLE } from "../convex/domain/analysisLifecycle.ts";
import {
  CONTENT_VERDICT_MATRIX,
  classifyScoreBand,
  classifyDeceptionTier,
  classifyTrustRating,
} from "../convex/domain/scoring.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_PATH = path.join(
  REPO_ROOT,
  "formal",
  "lean",
  "GriftFilter",
  "GeneratedTables.lean"
);

function snakeToLowerCamel(value) {
  return value.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
}

function leanCtor(value) {
  return `.${snakeToLowerCamel(value)}`;
}

function renderLeanFile() {
  const jobRules = JOB_TRANSITION_TABLE.map(
    (r) =>
      `  { fromStatus := ${leanCtor(r.from)}, event := ${leanCtor(r.event)}, allowed := ${r.allowed}, nextJobStatus := ${leanCtor(r.nextJobStatus)}, nextVideoStatus := ${leanCtor(r.nextVideoStatus)}, bumpRunGeneration := ${r.bumpRunGeneration}, clearStartedAt := ${r.clearStartedAt} }`
  ).join(",\n");

  const verdictRules = CONTENT_VERDICT_MATRIX.map(
    (r) =>
      `  { deceptionBand := ${leanCtor(r.deceptionBand)}, substanceBand := ${leanCtor(r.substanceBand)}, verdict := ${leanCtor(r.verdict)} }`
  ).join(",\n");

  const scoreBands = [];
  const deceptionTiers = [];
  const trustRatings = [];
  for (let s = 0; s <= 100; s++) {
    scoreBands.push(leanCtor(classifyScoreBand(s)));
    deceptionTiers.push(leanCtor(classifyDeceptionTier(s)));
    trustRatings.push(leanCtor(classifyTrustRating(s)));
  }

  return `-- AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.
-- Generated from production TypeScript sources:
--   * convex/domain/analysisLifecycle.ts (JOB_TRANSITION_TABLE)
--   * convex/domain/scoring.ts (CONTENT_VERDICT_MATRIX, classifyScoreBand, classifyDeceptionTier, classifyTrustRating)
-- Regenerate via: npm run export:lean

namespace GriftFilter

inductive JobStatus where
  | queued
  | processing
  | completed
  | failed
  deriving DecidableEq, Repr, BEq

def allJobStatuses : List JobStatus :=
  [.queued, .processing, .completed, .failed]

inductive VideoStatus where
  | pending
  | fetchingTranscript
  | analyzing
  | completed
  | failed
  deriving DecidableEq, Repr, BEq

inductive JobEvent where
  | claim
  | advanceStep
  | complete
  | failRetryable
  | failPermanent
  | recoverRequeue
  | recoverFail
  | resubmit
  deriving DecidableEq, Repr, BEq

def allJobEvents : List JobEvent :=
  [.claim, .advanceStep, .complete, .failRetryable, .failPermanent, .recoverRequeue, .recoverFail, .resubmit]

structure JobTransitionRule where
  fromStatus : JobStatus
  event : JobEvent
  allowed : Bool
  nextJobStatus : JobStatus
  nextVideoStatus : VideoStatus
  bumpRunGeneration : Bool
  clearStartedAt : Bool
  deriving DecidableEq, Repr, BEq

def jobTransitionTable : List JobTransitionRule := [
${jobRules}
]

inductive ScoreBand where
  | low
  | medium
  | high
  deriving DecidableEq, Repr, BEq

def allScoreBands : List ScoreBand :=
  [.low, .medium, .high]

inductive DeceptionTier where
  | genuinelyEducational
  | mostlyLegitimate
  | moderatelyPromotional
  | marketingHeavy
  | heavyGrift
  | pureGrift
  deriving DecidableEq, Repr, BEq

inductive TrustRating where
  | high
  | medium
  | low
  deriving DecidableEq, Repr, BEq

inductive ContentVerdict where
  | gem
  | solidValue
  | honestLightweight
  | valuableButHyped
  | mixedPromo
  | promotionalFluff
  | manipulativeNuggets
  | heavyGriftMixed
  | pureGrift
  deriving DecidableEq, Repr, BEq

structure VerdictRule where
  deceptionBand : ScoreBand
  substanceBand : ScoreBand
  verdict : ContentVerdict
  deriving DecidableEq, Repr, BEq

def verdictMatrix : List VerdictRule := [
${verdictRules}
]

def scoreBandTable : List ScoreBand := [
  ${scoreBands.join(", ")}
]

def deceptionTierTable : List DeceptionTier := [
  ${deceptionTiers.join(", ")}
]

def trustRatingTable : List TrustRating := [
  ${trustRatings.join(", ")}
]

end GriftFilter
`;
}

const generated = renderLeanFile();
const checkOnly = process.argv.includes("--check");

if (checkOnly) {
  if (!fs.existsSync(OUTPUT_PATH)) {
    console.error(`[export-state-tables] Missing generated file: ${OUTPUT_PATH}`);
    process.exit(1);
  }
  const existing = fs.readFileSync(OUTPUT_PATH, "utf8");
  if (existing !== generated) {
    console.error(
      `[export-state-tables] Drift detected in ${path.relative(REPO_ROOT, OUTPUT_PATH)}. Run 'npm run export:lean' to regenerate.`
    );
    process.exit(1);
  }
  console.log("[export-state-tables] Lean tables are in sync with production TypeScript.");
  process.exit(0);
}

fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, generated, "utf8");
console.log(
  `[export-state-tables] Wrote ${path.relative(REPO_ROOT, OUTPUT_PATH)} ` +
    `(${JOB_TRANSITION_TABLE.length} job rules, ${CONTENT_VERDICT_MATRIX.length} verdict cells, 101 score points)`
);
