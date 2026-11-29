import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tryResolveFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Support Next.js @/* alias
    if (specifier.startsWith("@/")) {
      const target = path.join(REPO_ROOT, specifier.slice(2));
      const resolved = tryResolveFile(target);
      if (resolved) {
        return { url: resolved, shortCircuit: true };
      }
    }

    // Support relative extensionless .ts imports and NodeNext .js -> .ts mapping
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL &&
      context.parentURL.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const rawTarget = path.resolve(parentDir, specifier);

      if (specifier.endsWith(".js") && !fs.existsSync(rawTarget)) {
        const tsTarget = rawTarget.slice(0, -3) + ".ts";
        if (fs.existsSync(tsTarget)) {
          return { url: pathToFileURL(tsTarget).href, shortCircuit: true };
        }
      }

      if (!path.extname(specifier)) {
        const resolved = tryResolveFile(rawTarget);
        if (resolved) {
          return { url: resolved, shortCircuit: true };
        }
      }
    }

    return nextResolve(specifier, context);
  },
});
