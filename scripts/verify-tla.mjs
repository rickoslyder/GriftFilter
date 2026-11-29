#!/usr/bin/env node
/**
 * Runs TLC model checking on all formal/tla/*.tla specs:
 *   - <Spec>_Fixed.cfg MUST PASS (exit 0, no invariant violations)
 *   - <Spec>_Buggy*.cfg MUST FAIL with the exact expected violated invariant
 *
 * Pins immutable tla2tools release v1.7.4 and verifies SHA256 before running TLC.
 * Prefers TLA2TOOLS_JAR env var, falling back to /usr/local/share/tla/tla2tools-v1.7.4.jar.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TLA_DIR = path.join(REPO_ROOT, "formal", "tla");

const PINNED_TLA_VERSION = "v1.7.4";
const PINNED_TLA_URL = `https://github.com/tlaplus/tlaplus/releases/download/${PINNED_TLA_VERSION}/tla2tools.jar`;
const PINNED_TLA_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const DEFAULT_LOCAL_JAR = `/usr/local/share/tla/tla2tools-${PINNED_TLA_VERSION}.jar`;
const TLC_SAFETY_VIOLATION_EXIT_CODE = 12;

const TLA_JAR = process.env.TLA2TOOLS_JAR || DEFAULT_LOCAL_JAR;

// Every _Buggy*.cfg MUST explicitly map to the exact safety invariant it isolates and breaks.
const EXPECTED_BUGGY_VIOLATIONS = {
  "AnalysisJobLifecycle_Buggy.cfg": "NoDuplicateAnalysis",
  "AnalysisJobLifecycle_Buggy_StaleRevert.cfg": "CompletedIsTerminal",
  "AnalysisJobLifecycle_Buggy_WorkerDedup.cfg": "ActiveGenerationBacked",
  "SearchRequestGen_Buggy.cfg": "DisplayedResultsMatchQuery",
};

if (!fs.existsSync(TLA_JAR)) {
  console.error(
    `[verify-tla] tla2tools.jar (${PINNED_TLA_VERSION}) not found at ${TLA_JAR}\n` +
      `  Download from ${PINNED_TLA_URL} (expected SHA256 ${PINNED_TLA_SHA256})`
  );
  process.exit(1);
}

const actualSha256 = crypto.createHash("sha256").update(fs.readFileSync(TLA_JAR)).digest("hex");
if (actualSha256 !== PINNED_TLA_SHA256) {
  console.error(
    `[verify-tla] SHA256 mismatch for ${TLA_JAR}!\n` +
      `  Expected (${PINNED_TLA_VERSION}): ${PINNED_TLA_SHA256}\n` +
      `  Actual:   ${actualSha256}\n` +
      `  Official URL: ${PINNED_TLA_URL}`
  );
  process.exit(1);
}
console.log(
  `[verify-tla] Verified ${path.basename(TLA_JAR)} (${PINNED_TLA_VERSION}, sha256=${actualSha256})`
);

const specs = fs
  .readdirSync(TLA_DIR)
  .filter((f) => f.endsWith(".tla"))
  .sort();

if (specs.length === 0) {
  console.error("[verify-tla] No .tla specs found in formal/tla/");
  process.exit(1);
}

function runTlc(tlaFile, cfgFile) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "griftfilter-tlc-"));
  const metaDir = path.join(workDir, "meta");
  fs.mkdirSync(metaDir, { recursive: true });
  fs.copyFileSync(path.join(TLA_DIR, tlaFile), path.join(workDir, tlaFile));
  fs.copyFileSync(path.join(TLA_DIR, cfgFile), path.join(workDir, cfgFile));
  const start = Date.now();
  try {
    const proc = spawnSync(
      "java",
      [
        "-XX:+UseParallelGC",
        "-cp",
        TLA_JAR,
        "tlc2.TLC",
        "-workers",
        "1",
        "-deadlock",
        "-metadir",
        metaDir,
        "-config",
        cfgFile,
        tlaFile,
      ],
      {
        cwd: workDir,
        encoding: "utf8",
      }
    );
    const elapsedMs = Date.now() - start;
    const output = `${proc.stdout || ""}\n${proc.stderr || ""}`;
    const statesMatch = output.match(/(\d+)\s+states generated,\s+(\d+)\s+distinct states found/);
    const violationMatch = output.match(/Error:\s+Invariant\s+(\w+)\s+is violated\./);

    return {
      status: proc.status ?? 1,
      elapsedMs,
      statesGenerated: statesMatch ? Number(statesMatch[1]) : null,
      distinctStates: statesMatch ? Number(statesMatch[2]) : null,
      violatedInvariant: violationMatch ? violationMatch[1] : null,
      output,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

let allOk = true;

for (const spec of specs) {
  const base = path.basename(spec, ".tla");
  const fixedCfg = `${base}_Fixed.cfg`;
  const buggyCfgs = fs
    .readdirSync(TLA_DIR)
    .filter((f) => f.startsWith(`${base}_Buggy`) && f.endsWith(".cfg"))
    .sort();

  const fixedRes = runTlc(spec, fixedCfg);
  if (fixedRes.status !== 0) {
    console.error(`[verify-tla] FAIL: ${fixedCfg} expected PASS, got exit ${fixedRes.status}`);
    console.error(fixedRes.output);
    allOk = false;
  } else {
    console.log(
      `[verify-tla] PASS: ${fixedCfg} ` +
        `(${fixedRes.statesGenerated} states generated, ${fixedRes.distinctStates} distinct, ${fixedRes.elapsedMs}ms)`
    );
  }

  for (const buggyCfg of buggyCfgs) {
    const expectedInvariant = EXPECTED_BUGGY_VIOLATIONS[buggyCfg];
    if (!expectedInvariant) {
      console.error(
        `[verify-tla] FAIL: ${buggyCfg} has no registered entry in EXPECTED_BUGGY_VIOLATIONS`
      );
      allOk = false;
      continue;
    }

    const buggyRes = runTlc(spec, buggyCfg);
    if (
      buggyRes.status !== TLC_SAFETY_VIOLATION_EXIT_CODE ||
      buggyRes.violatedInvariant !== expectedInvariant
    ) {
      console.error(
        `[verify-tla] FAIL: ${buggyCfg} expected rc=${TLC_SAFETY_VIOLATION_EXIT_CODE} and invariant violation '${expectedInvariant}', ` +
          `got rc=${buggyRes.status} (violated='${buggyRes.violatedInvariant ?? "none"}')`
      );
      console.error(buggyRes.output);
      allOk = false;
    } else {
      console.log(
        `[verify-tla] PASS (expected bug caught, rc=${buggyRes.status}): ${buggyCfg} violated ${buggyRes.violatedInvariant} ` +
          `(${buggyRes.statesGenerated} states generated, ${buggyRes.distinctStates} distinct, ${buggyRes.elapsedMs}ms)`
      );
    }
  }
}

if (!allOk) {
  process.exit(1);
}
console.log("[verify-tla] All TLA+ Fixed and Buggy checks succeeded.");
