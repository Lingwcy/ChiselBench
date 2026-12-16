import fs from "node:fs";
import path from "node:path";
import type {
  BenchmarkRunSummary,
  BenchmarkTrack,
  DatasetSplit,
  EvaluationRecord,
  FeedbackRegime,
  ToolRegime,
} from "../schema/types.ts";
import { loadDatasetTasks } from "../dataset/loader.ts";
import { ChiselEnv } from "../env/chisel-env.ts";
import { evaluateBatchIsolated } from "../env/isolated-eval.ts";
import { formatSummaryMarkdown, summarizeEvaluations } from "../evaluators/index.ts";
import {
  exportLeaderboardLatex,
  exportTrackBreakdownLatex,
} from "../evaluators/latex-export.ts";
import {
  captureReproducibilityFingerprint,
  computeExtendedStats,
  formatLeaderboardMarkdown,
  type ExtendedRunStats,
  type LeaderboardEntry,
} from "../evaluators/stats.ts";
import {
  stripEntriesForStorage,
  writeEvaluationArtifacts,
  writeJsonl,
  writeRunManifest,
  writeRunSummary,
} from "../io/run-store.ts";
import { runOpenAiAgentBenchmark, type AgentMode } from "./openai-runner.ts";

export type MatrixRunSpec = {
  readonly id: string;
  readonly label?: string;
  /** Offline deterministic baseline ("reference" | "naive") OR live LLM model name. */
  readonly baseline?: "reference" | "naive";
  readonly model?: string;
  readonly baseUrl?: string;
  readonly agentMode?: AgentMode;
  readonly regime?: ToolRegime;
  readonly feedback?: FeedbackRegime;
  readonly split?: DatasetSplit;
  readonly track?: BenchmarkTrack;
  readonly maxTurns?: number;
  readonly maxTokens?: number;
  readonly nSamples?: number;
  readonly concurrency?: number;
  readonly isolated?: boolean;
  readonly exportArtifacts?: boolean;
};

export type ExperimentMatrixConfig = {
  readonly name: string;
  readonly outputDir: string;
  readonly runs: readonly MatrixRunSpec[];
};

export type MatrixRunOutcome = {
  readonly id: string;
  readonly runDir: string;
  readonly summary: BenchmarkRunSummary;
  readonly stats: ExtendedRunStats;
};

/**
 * Executes a declarative multi-configuration ablation matrix (Inspect AI / HELM / OSWorld pattern),
 * writing each cell to `<outputDir>/<run.id>/` and aggregating unified `leaderboard.md` & `tables.tex`.
 */
export async function runExperimentMatrix(
  config: ExperimentMatrixConfig,
  options: {
    readonly datasetDir: string;
    readonly datasetManifestHash: string;
    readonly outputDir?: string;
    readonly apiKey?: string;
    readonly defaultBaseUrl?: string;
    readonly dryRun?: boolean;
    readonly resume?: boolean;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<{
  readonly outputDir: string;
  readonly outcomes: readonly MatrixRunOutcome[];
  readonly leaderboardMarkdown: string;
  readonly latexTables: string;
}> {
  const outputDir = path.resolve(options.outputDir ?? config.outputDir);
  if (options.dryRun) {
    return {
      outputDir,
      outcomes: [],
      leaderboardMarkdown: `Dry run (${config.name}): ${config.runs.length} experiment cell(s) planned -> ${config.runs.map((r) => r.id).join(", ")}`,
      latexTables: "",
    };
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const outcomes: MatrixRunOutcome[] = [];

  for (const spec of config.runs) {
    const runDir = path.join(outputDir, spec.id);
    const regime: ToolRegime = spec.regime ?? "full_dsl";
    const tasks = loadDatasetTasks({
      datasetDir: options.datasetDir,
      split: spec.split,
      track: spec.track,
    });

    if (spec.baseline) {
      const workPairs = tasks.map((t) => ({
        task: t,
        submission:
          spec.baseline === "reference"
            ? t.referenceSubmission
            : {
                taskId: t.id,
                modelId: "naive-box-baseline",
                mode: "replace" as const,
                script: `voxel.setElementName("walls"); voxel.drawBox([0, 0, 0], [6, 4, 6], "stone", true);`,
              },
      }));
      const keepFinalEntries = Boolean(spec.exportArtifacts);
      const rawRecords = spec.isolated
        ? await evaluateBatchIsolated(workPairs, {
            regime,
            keepFinalEntries,
            ...(spec.concurrency ? { concurrency: spec.concurrency } : {}),
          })
        : workPairs.map((p) =>
            ChiselEnv.evaluateSubmission(p.task, p.submission, { regime, keepFinalEntries }),
          );

      const records: EvaluationRecord[] = [];
      for (const r of rawRecords) {
        if (spec.exportArtifacts && r.finalEntries) {
          writeEvaluationArtifacts(runDir, r.instance_id, r.finalEntries);
        }
        records.push(stripEntriesForStorage({ ...r, sample_id: 0 }));
      }
      const label = spec.label ?? (spec.baseline === "reference" ? "reference-gold" : "naive-box-baseline");
      const summary = summarizeEvaluations(records, { label, regime });
      const stats = computeExtendedStats(records);
      const md = formatSummaryMarkdown(summary, records);
      writeRunManifest(runDir, {
        benchmarkName: "ChiselBench",
        benchmarkVersion: "1.0.0",
        matrix: config.name,
        mode: spec.isolated ? "offline-eval-isolated" : "offline-eval",
        label,
        regime,
        taskCount: records.length,
        fingerprint: captureReproducibilityFingerprint(options.datasetManifestHash),
        evaluatedAt: new Date().toISOString(),
      });
      writeJsonl(path.join(runDir, "evaluations.jsonl"), records);
      writeRunSummary(runDir, summary, md);
      fs.writeFileSync(path.join(runDir, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`, "utf8");
      outcomes.push({ id: spec.id, runDir, summary, stats });
    } else if (spec.model) {
      if (!options.apiKey) {
        throw new Error(`Matrix cell "${spec.id}" requires an API key for model "${spec.model}".`);
      }
      await runOpenAiAgentBenchmark({
        tasks,
        datasetManifestHash: options.datasetManifestHash,
        runDir,
        apiKey: options.apiKey,
        baseUrl: spec.baseUrl ?? options.defaultBaseUrl ?? "https://api.openai.com/v1",
        model: spec.model,
        agentMode: spec.agentMode ?? "tool_calling",
        regime,
        feedback: spec.feedback ?? "lint_slice2d",
        maxTurns: spec.maxTurns ?? 4,
        maxTokens: spec.maxTokens ?? 3000,
        nSamples: spec.nSamples ?? 1,
        concurrency: spec.concurrency ?? 2,
        resume: options.resume ?? true,
        exportArtifacts: spec.exportArtifacts ?? false,
        isolatedEval: spec.isolated ?? false,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      const summary = JSON.parse(
        fs.readFileSync(path.join(runDir, "summary.json"), "utf8"),
      ) as BenchmarkRunSummary;
      const stats = JSON.parse(
        fs.readFileSync(path.join(runDir, "stats.json"), "utf8"),
      ) as ExtendedRunStats;
      outcomes.push({ id: spec.id, runDir, summary, stats });
    } else {
      throw new Error(`Matrix cell "${spec.id}" must specify either "baseline" or "model".`);
    }
  }

  const entries: LeaderboardEntry[] = outcomes.map((o) => ({
    runId: o.id,
    summary: o.summary,
    stats: o.stats,
  }));
  const leaderboardMarkdown = formatLeaderboardMarkdown(entries);
  const latexTables = `${exportLeaderboardLatex(entries)}\n${exportTrackBreakdownLatex(entries)}`;
  fs.writeFileSync(path.join(outputDir, "leaderboard.md"), `${leaderboardMarkdown}\n`, "utf8");
  fs.writeFileSync(path.join(outputDir, "tables.tex"), latexTables, "utf8");

  return { outputDir, outcomes, leaderboardMarkdown, latexTables };
}
