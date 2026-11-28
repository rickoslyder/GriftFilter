#!/usr/bin/env node
/**
 * Architectural Ratchet Gate for GriftFilter.
 * Enforces structural ownership, layering, type discipline, worker/Convex contract parity,
 * TLA+ Models: sync, and Lean 4 zero-sorry + table export freshness.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import * as ConvexConstants from "../convex/domain/constants.ts";
import * as WorkerCore from "../analysis-worker/src/core.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const RATCHET_BASELINES = {
  maxExplicitAny: 0,
  maxAsUnknownAs: 0,
};

const failures = [];
const stats = {};

function walkFiles(dir, exts, excludeDirs = new Set(["node_modules", ".next", "dist", "_generated", ".lake"])) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (excludeDirs.has(entry.name)) continue;
      out.push(...walkFiles(path.join(dir, entry.name), exts, excludeDirs));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function rel(filePath) {
  return path.relative(REPO_ROOT, filePath);
}

const sourceDirs = ["app", "components", "convex", "lib", path.join("analysis-worker", "src")];
const allTsFiles = sourceDirs.flatMap((d) => walkFiles(path.join(REPO_ROOT, d), [".ts", ".tsx"]));

// ---------------------------------------------------------------------------
// 1. Single Owner for analysisJobs database writes
// ---------------------------------------------------------------------------
const nonOwnerJobWrites = [];
for (const file of walkFiles(path.join(REPO_ROOT, "convex"), [".ts"])) {
  if (rel(file) === "convex/analysisJobs.ts" || rel(file) === "convex/schema.ts") continue;
  const content = fs.readFileSync(file, "utf8");
  if (/\.insert\(\s*["']analysisJobs["']/.test(content)) {
    nonOwnerJobWrites.push(`${rel(file)} inserts directly into analysisJobs`);
  }
  if (/\.query\(\s*["']analysisJobs["']/.test(content) && /\.patch\(/.test(content)) {
    nonOwnerJobWrites.push(`${rel(file)} queries and patches analysisJobs directly`);
  }
}
stats.nonOwnerJobWrites = nonOwnerJobWrites.length;
for (const msg of nonOwnerJobWrites) failures.push(`[Owner] ${msg}`);

// ---------------------------------------------------------------------------
// 2. Cross-layer import discipline
// ---------------------------------------------------------------------------
const crossLayerViolations = [];

// Pure domain modules must not depend on Convex server runtime, React, or Next.js
for (const file of walkFiles(path.join(REPO_ROOT, "convex", "domain"), [".ts"])) {
  const content = fs.readFileSync(file, "utf8");
  if (/from\s+["'](convex\/|react|next\/|\.\.\/_generated)/.test(content)) {
    crossLayerViolations.push(`${rel(file)} imports framework/runtime module inside pure convex/domain`);
  }
}

// Pure UI state reducer module must stay React-free and Convex-runtime-free
const uiStateFile = path.join(REPO_ROOT, "lib", "ui-state.ts");
if (fs.existsSync(uiStateFile)) {
  const content = fs.readFileSync(uiStateFile, "utf8");
  if (/from\s+["'](react|convex\/react|next\/)/.test(content)) {
    crossLayerViolations.push(`lib/ui-state.ts must remain pure (no react/convex/next imports)`);
  }
}

// analysis-worker must stay self-contained for standalone Docker builds
for (const file of walkFiles(path.join(REPO_ROOT, "analysis-worker", "src"), [".ts"])) {
  const content = fs.readFileSync(file, "utf8");
  if (/from\s+["']\.\.\/\.\.\//.test(content)) {
    crossLayerViolations.push(`${rel(file)} imports outside analysis-worker/src (breaks Docker build)`);
  }
}

// No invalid `export const dynamic` inside "use client" components
for (const file of walkFiles(path.join(REPO_ROOT, "app"), [".ts", ".tsx"])) {
  const content = fs.readFileSync(file, "utf8");
  if (/^\s*["']use client["']/.test(content) && /export\s+const\s+dynamic\s*=/.test(content)) {
    crossLayerViolations.push(`${rel(file)} exports route segment config 'dynamic' inside a client component`);
  }
}

stats.crossLayerViolations = crossLayerViolations.length;
for (const msg of crossLayerViolations) failures.push(`[Layer] ${msg}`);

// ---------------------------------------------------------------------------
// 3. Type discipline ratchet (explicit `any` and `as unknown as`)
// ---------------------------------------------------------------------------
let explicitAnyCount = 0;
let asUnknownAsCount = 0;
const anyLocations = [];
const castLocations = [];

for (const file of allTsFiles) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    if (/:\s*any\b|\bas\s+any\b|<any>|\bany\[\]/.test(line)) {
      explicitAnyCount++;
      anyLocations.push(`${rel(file)}:${idx + 1}`);
    }
    if (/\bas\s+unknown\s+as\b/.test(line)) {
      asUnknownAsCount++;
      castLocations.push(`${rel(file)}:${idx + 1}`);
    }
  });
}

stats.explicitAnyCount = explicitAnyCount;
stats.asUnknownAsCount = asUnknownAsCount;

if (explicitAnyCount > RATCHET_BASELINES.maxExplicitAny) {
  failures.push(
    `[Types] Explicit 'any' count ${explicitAnyCount} exceeds ratchet baseline ${RATCHET_BASELINES.maxExplicitAny}: ${anyLocations.join(", ")}`
  );
}
if (asUnknownAsCount > RATCHET_BASELINES.maxAsUnknownAs) {
  failures.push(
    `[Types] 'as unknown as' count ${asUnknownAsCount} exceeds ratchet baseline ${RATCHET_BASELINES.maxAsUnknownAs}: ${castLocations.join(", ")}`
  );
}

// ---------------------------------------------------------------------------
// 4. Worker concurrency & secret safety ratchets
// ---------------------------------------------------------------------------
const workerToolsPath = path.join(REPO_ROOT, "analysis-worker", "src", "analysis-tools.ts");
const workerToolsContent = fs.readFileSync(workerToolsPath, "utf8");
if (/^(?:export\s+)?let\s+captured/m.test(workerToolsContent)) {
  failures.push(`[Concurrency] analysis-worker/src/analysis-tools.ts declares module-global 'let captured*' state`);
}

const workerIndexPath = path.join(REPO_ROOT, "analysis-worker", "src", "index.ts");
const workerIndexContent = fs.readFileSync(workerIndexPath, "utf8");
if (/webhookSecret\?\.substring|starts with:/.test(workerIndexContent)) {
  failures.push(`[Security] analysis-worker/src/index.ts logs WEBHOOK_SECRET prefix`);
}

// ---------------------------------------------------------------------------
// 5. Worker <-> Convex contract parity
// ---------------------------------------------------------------------------
const parityChecks = [
  ["VERIFICATION_STATUSES", ConvexConstants.VERIFICATION_STATUSES, WorkerCore.VERIFICATION_STATUSES],
  ["CLAIM_SEVERITIES", ConvexConstants.CLAIM_SEVERITIES, WorkerCore.CLAIM_SEVERITIES],
  ["CORRECTION_SEVERITIES", ConvexConstants.CORRECTION_SEVERITIES, WorkerCore.CORRECTION_SEVERITIES],
];
for (const [name, convexVal, workerVal] of parityChecks) {
  if (JSON.stringify(convexVal) !== JSON.stringify(workerVal)) {
    failures.push(`[Contract] ${name} drifted between convex/domain/constants.ts and analysis-worker/src/core.ts`);
  }
}
stats.contractParityChecks = parityChecks.length;

// ---------------------------------------------------------------------------
// 6. TLA+ Models: header sync & paired _Fixed / _Buggy configs
// ---------------------------------------------------------------------------
const tlaDir = path.join(REPO_ROOT, "formal", "tla");
const tlaFiles = walkFiles(tlaDir, [".tla"]);
stats.tlaSpecs = tlaFiles.length;
if (tlaFiles.length === 0) {
  failures.push("[TLA+] No .tla specs found in formal/tla/");
}
for (const tlaFile of tlaFiles) {
  const baseName = path.basename(tlaFile, ".tla");
  const content = fs.readFileSync(tlaFile, "utf8");
  const modelsMatch = content.match(/Models:\s*(.+)/);
  if (!modelsMatch) {
    failures.push(`[TLA+] ${rel(tlaFile)} missing required 'Models:' header`);
  } else {
    const targets = modelsMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (targets.length === 0) {
      failures.push(`[TLA+] ${rel(tlaFile)} has empty 'Models:' header`);
    }
    for (const target of targets) {
      if (!fs.existsSync(path.join(REPO_ROOT, target))) {
        failures.push(`[TLA+] ${rel(tlaFile)} Models: target missing on disk: ${target}`);
      }
    }
  }

  const fixedCfg = path.join(tlaDir, `${baseName}_Fixed.cfg`);
  if (!fs.existsSync(fixedCfg)) {
    failures.push(`[TLA+] Missing ${rel(fixedCfg)}`);
  }
  const buggyCfgs = fs
    .readdirSync(tlaDir)
    .filter((name) => name.startsWith(`${baseName}_Buggy`) && name.endsWith(".cfg"));
  if (buggyCfgs.length === 0) {
    failures.push(`[TLA+] Missing ${baseName}_Buggy*.cfg in formal/tla/`);
  }
}

// ---------------------------------------------------------------------------
// 7. Lean 4 zero-sorry & export drift check
// ---------------------------------------------------------------------------
const leanDir = path.join(REPO_ROOT, "formal", "lean");
const leanFiles = walkFiles(leanDir, [".lean"]).filter(
  (f) => path.basename(f) !== "lakefile.lean"
);
stats.leanFiles = leanFiles.length;
let sorryCount = 0;
let theoremCount = 0;
for (const leanFile of leanFiles) {
  const content = fs.readFileSync(leanFile, "utf8");
  const withoutLineComments = content.replace(/--.*$/gm, "");
  const sorryMatches = withoutLineComments.match(/\b(sorry|admit|axiom)\b/g);
  if (sorryMatches) {
    sorryCount += sorryMatches.length;
    failures.push(`[Lean] Disallowed proof hole (${sorryMatches.join(", ")}) in ${rel(leanFile)}`);
  }
  const theoremMatches = withoutLineComments.match(/\btheorem\s+[A-Za-z0-9_]+/g);
  if (theoremMatches) {
    theoremCount += theoremMatches.length;
  }
}
stats.leanTheorems = theoremCount;
stats.leanSorryCount = sorryCount;

try {
  execFileSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--import",
      path.join(REPO_ROOT, "scripts", "ts-resolve-hook.mjs"),
      path.join(REPO_ROOT, "scripts", "export-state-tables.mjs"),
      "--check",
    ],
    { stdio: "pipe" }
  );
  stats.leanDrift = "in_sync";
} catch (err) {
  stats.leanDrift = "DRIFT";
  const stderr = err && err.stderr ? String(err.stderr).trim() : String(err);
  failures.push(`[Lean Drift] ${stderr}`);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
console.log("[ratchets] Summary:", JSON.stringify(stats));
if (failures.length > 0) {
  console.error(`[ratchets] FAILED (${failures.length} violation(s)):`);
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log("[ratchets] ALL ARCHITECTURE RATCHETS PASSED.");
