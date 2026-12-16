import os from "node:os";
import { Worker } from "node:worker_threads";
import type { ChiselBenchSubmission, ChiselBenchTask, EvaluationRecord } from "../schema/types.ts";
import { buildFailedEvaluation } from "../evaluators/index.ts";
import type { ChiselEnvConfig } from "./chisel-env.ts";

export type IsolatedEvalOptions = ChiselEnvConfig & {
  readonly keepFinalEntries?: boolean;
  /** Hard wall-clock timeout before forcibly terminating the worker isolate (default 20s). */
  readonly wallTimeoutMs?: number;
  /** V8 old-generation heap cap in MB to prevent OOM scripts from crashing the harness (default 256MB). */
  readonly maxMemoryMb?: number;
};

/**
 * Evaluates an untrusted LLM submission inside an isolated Node `worker_threads` V8 isolate
 * with hard memory limits and wall-clock termination (SWE-bench / 3DCodeBench sandbox isolation).
 * Pathological infinite loops, stack overflows, or memory bombs cleanly return `executed: false`
 * without ever hanging or crashing the batch evaluation harness.
 */
export async function evaluateSubmissionIsolated(
  task: ChiselBenchTask,
  submission: ChiselBenchSubmission,
  options: IsolatedEvalOptions = {},
): Promise<EvaluationRecord> {
  const wallTimeoutMs = options.wallTimeoutMs ?? 20_000;
  const maxMemoryMb = options.maxMemoryMb ?? 256;
  const regime = options.regime ?? "full_dsl";
  const startedAt = Date.now();
  const workerUrl = new URL("./eval-worker.ts", import.meta.url);

  return new Promise<EvaluationRecord>((resolve) => {
    let settled = false;
    const finish = (rec: EvaluationRecord) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(rec);
    };

    const worker = new Worker(workerUrl, {
      workerData: {
        task,
        submission,
        config: {
          regime,
          feedback: options.feedback ?? "lint_slice2d",
          timeoutMs: options.timeoutMs ?? Math.max(1000, wallTimeoutMs - 2000),
          keepFinalEntries: options.keepFinalEntries ?? false,
        },
      },
      execArgv: ["--experimental-strip-types"],
      resourceLimits: {
        maxOldGenerationSizeMb: maxMemoryMb,
        maxYoungGenerationSizeMb: Math.min(64, Math.floor(maxMemoryMb / 4)),
      },
    });

    const timer = setTimeout(() => {
      void worker.terminate();
      finish(
        buildFailedEvaluation({
          task,
          regime,
          error: `Isolated worker terminated: exceeded wall-clock timeout (${wallTimeoutMs}ms).`,
          executionMs: Date.now() - startedAt,
        }),
      );
    }, wallTimeoutMs);

    worker.on("message", (rec: EvaluationRecord) => {
      finish(rec);
      void worker.terminate();
    });

    worker.on("error", (err) => {
      finish(
        buildFailedEvaluation({
          task,
          regime,
          error: `Isolated worker error: ${err instanceof Error ? err.message : String(err)}`,
          executionMs: Date.now() - startedAt,
        }),
      );
    });

    worker.on("exit", (code) => {
      if (!settled) {
        finish(
          buildFailedEvaluation({
            task,
            regime,
            error:
              code === 0
                ? "Isolated worker exited cleanly without returning an evaluation result."
                : `Isolated worker exited abnormally with code ${code} (possible OOM or fatal error).`,
            executionMs: Date.now() - startedAt,
          }),
        );
      }
    });
  });
}

/**
 * Evaluates a batch of `(task, submission)` pairs across a bounded parallel pool of V8
 * `worker_threads` isolates (SWE-bench `--max_workers` parity), preserving input order.
 */
export async function evaluateBatchIsolated(
  items: ReadonlyArray<{
    readonly task: ChiselBenchTask;
    readonly submission: ChiselBenchSubmission;
  }>,
  options: IsolatedEvalOptions & { readonly concurrency?: number } = {},
): Promise<EvaluationRecord[]> {
  const defaultWorkers = Math.max(1, Math.min(4, os.cpus().length));
  const limit = Math.max(1, Math.floor(options.concurrency ?? defaultWorkers));
  const results: EvaluationRecord[] = new Array(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx]!;
      results[idx] = await evaluateSubmissionIsolated(item.task, item.submission, options);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runWorker()));
  return results;
}
