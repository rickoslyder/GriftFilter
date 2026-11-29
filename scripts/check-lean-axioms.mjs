#!/usr/bin/env node
/**
 * Verifies via Lean 4 `#print axioms` that every theorem in formal/lean/GriftFilter/Proofs.lean
 * depends on zero unsound or compiler-trusted axioms (forbidding sorryAx, Lean.ofReduceBool,
 * Lean.trustCompiler, etc.).
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEAN_DIR = path.join(REPO_ROOT, "formal", "lean");
const MODULES_DIR = path.join(LEAN_DIR, "GriftFilter");

const ALLOWED_AXIOMS = new Set(["propext", "Classical.choice", "Quot.sound"]);

const leanModuleFiles = fs
  .readdirSync(MODULES_DIR)
  .filter((f) => f.endsWith(".lean"))
  .sort();

const theoremNames = [];
const imports = [];
for (const file of leanModuleFiles) {
  const modName = `GriftFilter.${path.basename(file, ".lean")}`;
  const source = fs
    .readFileSync(path.join(MODULES_DIR, file), "utf8")
    .replace(/\/-[\s\S]*?-\//g, "")
    .replace(/--.*$/gm, "");
  const matches = Array.from(source.matchAll(/\btheorem\s+([A-Za-z0-9_]+)/g), (m) => m[1]);
  if (matches.length > 0) {
    imports.push(`import ${modName}`);
    for (const name of matches) {
      theoremNames.push(name);
    }
  }
}

if (theoremNames.length === 0) {
  console.error("[check-lean-axioms] No theorems found in formal/lean/GriftFilter/");
  process.exit(1);
}

const probeScript = [
  ...imports,
  ...theoremNames.map((name) => `#print axioms GriftFilter.${name}`),
  "",
].join("\n");

const env = {
  ...process.env,
  PATH: `${process.env.HOME || ""}/.elan/bin:${process.env.PATH || ""}`,
};

const proc = spawnSync("lake", ["env", "lean", "--stdin"], {
  cwd: LEAN_DIR,
  input: probeScript,
  encoding: "utf8",
  env,
});

if (proc.status !== 0) {
  console.error("[check-lean-axioms] Lean axiom check failed to execute:");
  console.error(proc.stdout || "");
  console.error(proc.stderr || "");
  process.exit(1);
}

const output = `${proc.stdout || ""}\n${proc.stderr || ""}`;
const failures = [];
let verified = 0;

for (const name of theoremNames) {
  const fullName = `GriftFilter.${name}`;
  const zeroAxRe = new RegExp(`'${fullName}' does not depend on any axioms`);
  const depAxRe = new RegExp(`'${fullName}' depends on axioms:\\s*\\[([^\\]]*)\\]`);

  if (zeroAxRe.test(output)) {
    verified++;
    continue;
  }

  const depMatch = output.match(depAxRe);
  if (!depMatch) {
    failures.push(`${fullName}: missing #print axioms output`);
    continue;
  }

  const axioms = depMatch[1]
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  const disallowed = axioms.filter((a) => !ALLOWED_AXIOMS.has(a));
  if (disallowed.length > 0) {
    failures.push(`${fullName}: disallowed axiom(s): ${disallowed.join(", ")}`);
  } else {
    verified++;
  }
}

if (failures.length > 0) {
  console.error(`[check-lean-axioms] FAILED (${failures.length} violation(s)):`);
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(
  `[check-lean-axioms] PASS: verified ${verified}/${theoremNames.length} theorems (0 unsound/compiler-trusted axioms).`
);
