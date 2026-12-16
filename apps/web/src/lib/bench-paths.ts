import fs from "node:fs";
import path from "node:path";

/**
 * Resolves the ChiselBench Monorepo root regardless of whether Next.js
 * was launched from repo root or `apps/web/`.
 */
export function resolveMonorepoRoot(): string {
  const cwd = process.cwd();
  const candidates = [
    cwd,
    path.resolve(cwd, ".."),
    path.resolve(cwd, "../.."),
  ];
  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, "packages", "bench", "src", "cli.ts")) &&
      fs.existsSync(path.join(dir, "packages", "bench", "dataset", "manifest.json"))
    ) {
      return dir;
    }
  }
  return path.resolve(cwd, "../..");
}

export function getBenchPaths() {
  const root = resolveMonorepoRoot();
  const benchDir = path.join(root, "packages", "bench");
  return {
    root,
    benchDir,
    cliPath: path.join(benchDir, "src", "cli.ts"),
    datasetDir: path.join(benchDir, "dataset"),
    runsDir: path.join(root, "runs"),
  };
}
