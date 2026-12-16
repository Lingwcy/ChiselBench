import crypto from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { getBenchPaths } from "./bench-paths";
import type { BenchmarkJob } from "./types";

type MutableJob = {
  id: string;
  kind: BenchmarkJob["kind"];
  title: string;
  commandPreview: string;
  status: BenchmarkJob["status"];
  startedAt: string;
  finishedAt?: string;
  exitCode?: number;
  logs: string[];
  runId?: string;
};

const globalKey = "__CHISEL_BENCH_JOBS__";
const store: Map<string, MutableJob> =
  ((globalThis as Record<string, unknown>)[globalKey] as Map<string, MutableJob>) ??
  new Map<string, MutableJob>();
(globalThis as Record<string, unknown>)[globalKey] = store;

const MAX_LOG_LINES = 250;

export function listJobs(): BenchmarkJob[] {
  return Array.from(store.values())
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 12);
}

export function getJob(id: string): BenchmarkJob | undefined {
  return store.get(id);
}

export type LaunchJobRequest =
  | { readonly kind: "validate" }
  | {
      readonly kind: "eval_baseline";
      readonly baseline: "reference" | "naive";
      readonly split?: "all" | "dev" | "test";
      readonly regime?: "full_dsl" | "primitive_only";
      readonly isolated?: boolean;
      readonly exportArtifacts?: boolean;
      readonly runId?: string;
    }
  | {
      readonly kind: "run_llm";
      readonly model: string;
      readonly baseUrl?: string;
      readonly apiKey: string;
      readonly agentMode?: "tool_calling" | "json_loop";
      readonly regime?: "full_dsl" | "primitive_only";
      readonly feedback?: "single_shot" | "lint_only" | "lint_slice2d";
      readonly split?: "all" | "dev" | "test";
      readonly maxTurns?: number;
      readonly concurrency?: number;
      readonly isolated?: boolean;
      readonly exportArtifacts?: boolean;
      readonly resume?: boolean;
      readonly runId?: string;
    };

export function launchBenchmarkJob(req: LaunchJobRequest): BenchmarkJob {
  const { root, cliPath, runsDir } = getBenchPaths();
  const id = `job_${crypto.randomBytes(4).toString("hex")}`;
  const args = ["--no-warnings", "--experimental-strip-types", cliPath];
  const env: NodeJS.ProcessEnv = { ...process.env };
  let title = "";
  let runId: string | undefined;

  if (req.kind === "validate") {
    args.push("validate");
    title = "Dataset Integrity Audit (32 tasks)";
  } else if (req.kind === "eval_baseline") {
    const safeRunId =
      (req.runId?.trim() || `baseline_${req.baseline}${req.split && req.split !== "all" ? `_${req.split}` : ""}`)
        .replace(/[^a-zA-Z0-9_-]+/g, "_");
    runId = safeRunId;
    args.push(
      "eval",
      `--baseline=${req.baseline}`,
      `--regime=${req.regime ?? "full_dsl"}`,
      `--run-dir=${path.join(runsDir, safeRunId)}`,
    );
    if (req.split && req.split !== "all") args.push(`--split=${req.split}`);
    if (req.isolated !== false) args.push("--isolated", "--concurrency=4");
    if (req.exportArtifacts !== false) args.push("--export-artifacts");
    title = `Offline Baseline: ${req.baseline} (${req.split ?? "all"})`;
  } else {
    const safeModel = req.model.trim();
    if (!safeModel) throw new Error("Model name is required.");
    if (!req.apiKey.trim()) throw new Error("API key is required to launch a live model run.");

    const safeRunId =
      (
        req.runId?.trim() ||
        `${safeModel.replace(/[^a-zA-Z0-9_-]+/g, "_")}_${req.agentMode ?? "tool_calling"}_${req.split ?? "test"}`
      ).replace(/[^a-zA-Z0-9_-]+/g, "_");
    runId = safeRunId;

    // Pass API key strictly via ephemeral child process env (never written to disk)
    env.OPENAI_API_KEY = req.apiKey.trim();
    if (req.baseUrl?.trim()) {
      env.OPENAI_BASE_URL = req.baseUrl.trim();
    }

    args.push(
      "run",
      `--model=${safeModel}`,
      `--agent-mode=${req.agentMode ?? "tool_calling"}`,
      `--regime=${req.regime ?? "full_dsl"}`,
      `--feedback=${req.feedback ?? "lint_slice2d"}`,
      `--max-turns=${Math.max(1, Math.min(12, req.maxTurns ?? 5))}`,
      `--concurrency=${Math.max(1, Math.min(8, req.concurrency ?? 2))}`,
      `--run-id=${safeRunId}`,
    );
    if (req.baseUrl?.trim()) args.push(`--base-url=${req.baseUrl.trim()}`);
    if (req.split && req.split !== "all") args.push(`--split=${req.split}`);
    if (req.isolated !== false) args.push("--isolated");
    if (req.exportArtifacts !== false) args.push("--export-artifacts");
    if (req.resume !== false) args.push("--resume");
    title = `Live Run: ${safeModel} (${req.split ?? "test"})`;
  }

  const commandPreview = `node --experimental-strip-types packages/bench/src/cli.ts ${args.slice(3).join(" ")}`;
  const job: MutableJob = {
    id,
    kind: req.kind,
    title,
    commandPreview,
    status: "running",
    startedAt: new Date().toISOString(),
    logs: [`$ ${commandPreview}`],
    ...(runId ? { runId } : {}),
  };
  store.set(id, job);

  const pushLines = (chunk: Buffer) => {
    const lines = chunk.toString("utf8").split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      job.logs.push(line);
      if (job.logs.length > MAX_LOG_LINES) {
        job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
      }
    }
  };

  const child = spawn(process.execPath, args, {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", pushLines);
  child.stderr.on("data", pushLines);

  child.on("error", (err) => {
    job.logs.push(`[error] ${err.message}`);
    job.status = "failed";
    job.exitCode = 1;
    job.finishedAt = new Date().toISOString();
  });

  child.on("close", (code) => {
    job.exitCode = code ?? 1;
    job.status = code === 0 ? "completed" : "failed";
    job.finishedAt = new Date().toISOString();
    job.logs.push(`[done] exited with code ${job.exitCode}`);
  });

  return job;
}
