#!/usr/bin/env node
/**
 * Runs TLC model checking on all formal/tla/*.tla specs:
 *   - <Spec>_Fixed.cfg MUST PASS (exit 0, no invariant violations)
 *   - <Spec>_Buggy*.cfg MUST FAIL (non-zero exit with invariant/property violation)
 *
 * Uses TLA2TOOLS_JAR env var or defaults to /usr/local/share/tla/tla2tools.jar.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TLA_DIR = path.join(REPO_ROOT, "formal", "tla");
const TLA_JAR = process.env.TLA2TOOLS_JAR || "/usr/local/share/tla/tla2tools.jar";

if (!fs.existsSync(TLA_JAR)) {
  console.error(`[verify-tla] tla2tools.jar not found at ${TLA_JAR}`);
  process.exit(1);
}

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
        "auto",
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
    const buggyRes = runTlc(spec, buggyCfg);
    if (buggyRes.status === 0 || !buggyRes.violatedInvariant) {
      console.error(
        `[verify-tla] FAIL: ${buggyCfg} expected invariant violation, got exit ${buggyRes.status}`
      );
      console.error(buggyRes.output);
      allOk = false;
    } else {
      console.log(
        `[verify-tla] PASS (expected bug caught): ${buggyCfg} violated ${buggyRes.violatedInvariant} ` +
          `(${buggyRes.statesGenerated} states generated, ${buggyRes.distinctStates} distinct, ${buggyRes.elapsedMs}ms)`
      );
    }
  }
}

if (!allOk) {
  process.exit(1);
}
console.log("[verify-tla] All TLA+ Fixed and Buggy checks succeeded.");
