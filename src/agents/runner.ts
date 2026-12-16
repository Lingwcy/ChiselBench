import fs from "node:fs";
import path from "node:path";
import type {
  ChiselBenchTask,
  EvaluationRecord,
  FeedbackRegime,
  PredictionRecord,
  ToolRegime,
} from "../schema/types.ts";
import { ChiselEnv } from "../env/chisel-env.ts";
import { evaluateBatchIsolated } from "../env/isolated-eval.ts";
import {
  appendJsonl,
  readJsonl,
  stripEntriesForStorage,
  writeEvaluationArtifacts,
  writeJsonl,
  writeRunManifest,
  writeRunSummary,
} from "../io/run-store.ts";
import { formatSummaryMarkdown, summarizeEvaluations } from "../evaluators/index.ts";
import {
  captureReproducibilityFingerprint,
  computeExtendedStats,
} from "../evaluators/stats.ts";
import { runWithConcurrency } from "../runners/openai-runner.ts";
import type { ChiselAgentAdapter } from "./types.ts";

export type GenericBenchmarkRunOptions = {
  readonly tasks: readonly ChiselBenchTask[];
  readonly datasetManifestHash: string;
  readonly runDir: string;
  readonly regime: ToolRegime;
  readonly feedback: FeedbackRegime;
  readonly maxTurns?: number;
  readonly nSamples?: number;
  readonly concurrency?: number;
  readonly resume?: boolean;
  readonly isolatedEval?: boolean;
  readonly exportArtifacts?: boolean;
};

/**
 * Generic harness runner for any `ChiselAgentAdapter` implementation.
 * Handles concurrency, per-task error isolation, `--resume`, trajectory JSONL logging,
 * lossless `exportSubmission()`, offline evaluation, Wilson CI stats, and manifest fingerprinting.
 */
export async function runAgentBenchmark(
  adapter: ChiselAgentAdapter,
  options: GenericBenchmarkRunOptions,
): Promise<{
  readonly predictionsPath: string;
  readonly evaluationsPath: string;
  readonly markdown: string;
}> {
  const predictionsPath = path.join(options.runDir, "predictions.jsonl");
  const evaluationsPath = path.join(options.runDir, "evaluations.jsonl");
  const nSamples = Math.max(1, Math.floor(options.nSamples ?? 1));
  const maxTurns = Math.max(1, Math.floor(options.maxTurns ?? 4));

  const completed = new Map<string, PredictionRecord>();
  if (options.resume) {
    for (const row of readJsonl<PredictionRecord>(predictionsPath)) {
      if (row.status === "completed") {
        completed.set(`${row.instance_id}#${row.sample_id ?? 0}`, row);
      }
    }
  }

  const fingerprint = captureReproducibilityFingerprint(options.datasetManifestHash);
  writeRunManifest(options.runDir, {
    benchmarkName: "ChiselBench",
    benchmarkVersion: "1.0.0",
    adapter: adapter.name,
    regime: options.regime,
    feedback: options.feedback,
    maxTurns,
    nSamples,
    concurrency: options.concurrency ?? 1,
    taskCount: options.tasks.length,
    fingerprint,
    startedAt: new Date().toISOString(),
  });

  const workItems: Array<{ readonly task: ChiselBenchTask; readonly sampleId: number }> = [];
  for (const task of options.tasks) {
    for (let s = 0; s < nSamples; s++) {
      workItems.push({ task, sampleId: s });
    }
  }

  const allPredictions = await runWithConcurrency(
    workItems,
    options.concurrency ?? 1,
    async ({ task, sampleId }) => {
      const key = `${task.id}#${sampleId}`;
      const existing = completed.get(key);
      if (existing && existing.task_hash === task.contentHash) {
        return existing;
      }

      const startedAt = Date.now();
      const env = new ChiselEnv({ regime: options.regime, feedback: options.feedback });
      env.reset(task);

      try {
        const ep = await adapter.runEpisode(task, env, {
          regime: options.regime,
          feedback: options.feedback,
          maxTurns,
          sampleId,
        });
        if (ep.trajectory && ep.trajectory.length > 0) {
          const trajFile = nSamples > 1 ? `${task.id}__s${sampleId}.jsonl` : `${task.id}.jsonl`;
          writeJsonl(path.join(options.runDir, "trajectories", trajFile), ep.trajectory);
        }
        const envStats = env.getStats();
        const pred: PredictionRecord = {
          instance_id: task.id,
          sample_id: sampleId,
          task_hash: task.contentHash,
          model: adapter.name,
          regime: options.regime,
          feedback: options.feedback,
          status: envStats.revision > 0 ? "completed" : "error",
          turns_used: ep.turnsUsed,
          inspect_calls: envStats.inspectCalls,
          undo_calls: envStats.undoCalls,
          prompt_tokens: ep.promptTokens,
          completion_tokens: ep.completionTokens,
          latency_ms: Date.now() - startedAt,
          submission: env.exportSubmission(adapter.name),
        };
        appendJsonl(predictionsPath, pred);
        return pred;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errPred: PredictionRecord = {
          instance_id: task.id,
          sample_id: sampleId,
          task_hash: task.contentHash,
          model: adapter.name,
          regime: options.regime,
          feedback: options.feedback,
          status: "error",
          error: msg,
          turns_used: 0,
          inspect_calls: 0,
          undo_calls: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: Date.now() - startedAt,
          submission: { taskId: task.id, modelId: adapter.name, script: "" },
        };
        appendJsonl(predictionsPath, errPred);
        return errPred;
      }
    },
  );

  // Compact append-only crash-safe log into a clean deduplicated predictions.jsonl
  writeJsonl(predictionsPath, allPredictions);

  const evaluations: EvaluationRecord[] = [];
  const taskById = new Map(options.tasks.map((t) => [t.id, t]));
  const validPreds = allPredictions.filter((p) => taskById.has(p.instance_id));
  const rawEvals = options.isolatedEval
    ? await evaluateBatchIsolated(
        validPreds.map((p) => ({ task: taskById.get(p.instance_id)!, submission: p.submission })),
        {
          regime: options.regime,
          keepFinalEntries: Boolean(options.exportArtifacts),
          ...(options.concurrency ? { concurrency: options.concurrency } : {}),
        },
      )
    : validPreds.map((p) =>
        ChiselEnv.evaluateSubmission(taskById.get(p.instance_id)!, p.submission, {
          regime: options.regime,
          keepFinalEntries: Boolean(options.exportArtifacts),
        }),
      );

  for (let i = 0; i < validPreds.length; i++) {
    const pred = validPreds[i]!;
    const evalRec: EvaluationRecord = { ...rawEvals[i]!, sample_id: pred.sample_id ?? 0 };
    if (options.exportArtifacts && evalRec.finalEntries) {
      const artId = nSamples > 1 ? `${pred.instance_id}__s${pred.sample_id ?? 0}` : pred.instance_id;
      writeEvaluationArtifacts(options.runDir, artId, evalRec.finalEntries);
    }
    evaluations.push(stripEntriesForStorage(evalRec));
  }

  writeJsonl(evaluationsPath, evaluations);
  const summary = summarizeEvaluations(evaluations, { label: adapter.name, regime: options.regime });
  const stats = computeExtendedStats(evaluations, allPredictions);
  const markdown = formatSummaryMarkdown(summary, evaluations);
  writeRunSummary(options.runDir, summary, markdown);
  fs.writeFileSync(
    path.join(options.runDir, "stats.json"),
    `${JSON.stringify(stats, null, 2)}\n`,
    "utf8",
  );

  return { predictionsPath, evaluationsPath, markdown };
}

/**
 * Built-in Oracle (Gold Reference) adapter useful for smoke-testing custom harness pipelines.
 */
export const ReferenceGoldAdapter: ChiselAgentAdapter = {
  name: "reference-gold-adapter",
  async runEpisode(task, env) {
    env.applySubmission(task.referenceSubmission);
    env.step({ type: "finish" });
    return { turnsUsed: 1, promptTokens: 0, completionTokens: 0 };
  },
};
