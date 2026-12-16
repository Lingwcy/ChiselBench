import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  BenchmarkRunSummary,
  BenchmarkTrack,
  ChiselBenchSubmission,
  DatasetSplit,
  EvaluationRecord,
  FeedbackRegime,
  PredictionRecord,
  TaskDifficulty,
  ToolRegime,
} from "./schema/types.ts";
import { auditPredictionsRows, validatePredictionRecord } from "./schema/validate.ts";
import {
  buildDatasetManifest,
  DEFAULT_DATASET_DIR,
  exportDatasetJsonl,
  loadDatasetTasks,
  verifyDatasetManifest,
} from "./dataset/loader.ts";
import { validateDataset } from "./dataset/validator.ts";
import { ChiselEnv } from "./env/chisel-env.ts";
import { evaluateBatchIsolated } from "./env/isolated-eval.ts";
import { startStdioEnvServer } from "./env/stdio-server.ts";
import type { TrajectoryStep } from "./env/tool-protocol.ts";
import type { VoxelSceneEntry } from "./engine/shared/voxel.ts";
import { formatSummaryMarkdown, summarizeEvaluations } from "./evaluators/index.ts";
import { computeSpatialSimilarity } from "./evaluators/spatial-similarity.ts";
import {
  exportLeaderboardLatex,
  exportTrackBreakdownLatex,
} from "./evaluators/latex-export.ts";
import { analyzeRunTrajectories } from "./evaluators/trajectory-analytics.ts";
import {
  judgePairwiseRunsWithVlm,
  judgeSingleRunWithVlm,
  type VlmRunJudgeSummary,
} from "./evaluators/vlm-judge.ts";
import {
  captureReproducibilityFingerprint,
  compareRuns,
  computeExtendedStats,
  formatComparisonMarkdown,
  formatLeaderboardMarkdown,
  type ExtendedRunStats,
  type LeaderboardEntry,
} from "./evaluators/stats.ts";
import {
  readJsonl,
  stripEntriesForStorage,
  writeEvaluationArtifacts,
  writeJsonl,
  writeRunManifest,
  writeRunSummary,
} from "./io/run-store.ts";
import {
  runOpenAiAgentBenchmark,
  type AgentMode,
} from "./runners/openai-runner.ts";
import {
  runExperimentMatrix,
  type ExperimentMatrixConfig,
} from "./runners/matrix-runner.ts";
import {
  synthesizeRepairTaskFromBlueprintFile,
  type FaultKind,
} from "./pipeline/fault-injector.ts";

function parseFlags(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq > 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[arg.slice(2)] = next;
        i++;
      } else {
        out[arg.slice(2)] = "true";
      }
    }
  }
  return out;
}

function hashDatasetManifest(datasetDir: string): string {
  const manifestPath = path.join(datasetDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return "unpinned";
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(manifestPath, "utf8"))
    .digest("hex")
    .slice(0, 16);
}

function usage(): void {
  console.log(`ChiselBench v1.0 CLI

Usage:
  node --no-warnings --experimental-strip-types src/cli.ts <command> [options]

Commands:
  validate       [--write-manifest] [--verify-manifest] [--split=dev|test] [--track=...]
                 Audit task schemas, planted defects, gold 100% pass, anti-gaming & SHA-256 manifest.

  eval           (--baseline=reference|naive | --predictions=<predictions.jsonl>)
                 [--regime=full_dsl|primitive_only] [--isolated] [--concurrency=4] [--with-similarity] [--run-dir=<dir>] [--export-artifacts]
                 Deterministically score predictions offline without calling any LLM (parallel worker pool with --isolated).

  run            --model=<model> [--agent-mode=tool_calling|json_loop] [--n-samples=1]
                 [--regime=full_dsl|primitive_only] [--feedback=single_shot|lint_only|lint_slice2d]
                 [--max-turns=4] [--max-tokens=3000] [--concurrency=2] [--isolated] [--run-id=<id>] [--resume]
                 Run an OpenAI-compatible LLM against ChiselEnv with JSONL resumability & retry backoff.

  report         --run-dir=<runs/xxx>
                 Regenerate summary.json, stats.json, and report.md from evaluations.jsonl.

  compare        --run-a=<runs/a> --run-b=<runs/b> [--output=<diff.md>]
                 Paired A/B run comparison with task-level PASS/FAIL flips and exact McNemar p-value.

  leaderboard    [--runs-dir=<runs/>] [--output=<leaderboard.md>]
                 Aggregate multiple run directories into a ranked Markdown leaderboard with 95% Wilson CI.

  check-predictions --predictions=<file.jsonl> [--split=dev|test]
                 Pre-flight audit of a third-party predictions.jsonl (schema, duplicates, coverage, task_hash).

  inspect-run    --run-dir=<runs/xxx> [--task=<instance_id>]
                 Inspect run fingerprint, CI/cost stats, and replay step-by-step tool trajectory.

  export-dataset [--output=<dataset/instances.jsonl>]
                 Export dataset tasks to a flat HuggingFace-compatible JSONL file.

  export-latex   [--runs-dir=<runs/>] [--output=<runs/tables.tex>]
                 Generate camera-ready LaTeX booktabs leaderboard & track breakdown tables.

  judge          --run-dir=<runs/xxx> --model=<vlm-model> [--base-url=<url>]
                 Multi-view VLM-as-a-Judge architectural aesthetics rubric with Hierarchical Validity gating.

  judge-pairwise --run-a=<runs/a> --run-b=<runs/b> --model=<vlm-model> [--base-url=<url>] [--output=<judge.json>]
                 Position-bias-mitigated (swapped A/B & B/A) blind pairwise VLM Elo judge.

  serve-env      [--regime=full_dsl|primitive_only] [--feedback=single_shot|lint_only|lint_slice2d]
                 Start zero-dependency NDJSON stdio RPC server for Python/Go/Rust agent & RL harnesses.

  synthesize     --blueprint=<file.schem|.litematic> --id=<task_id> [--title=...]
                 [--faults=floating_cluster,roof_leak,door_obstruction] [--split=test] [--seed=42]
                 Generate a verified .schem-backed spatial_repair task automatically.

  matrix         --config=<experiments/matrix.json> [--output-dir=<dir>] [--dry-run] [--resume]
                 Run a declarative multi-configuration ablation matrix and export leaderboard.md + tables.tex.
`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") {
    usage();
    return;
  }

  const flags = parseFlags(rest);
  const datasetDir = flags["dataset-dir"] ? path.resolve(flags["dataset-dir"]) : DEFAULT_DATASET_DIR;
  const split =
    flags.split === "dev" || flags.split === "test" ? (flags.split as DatasetSplit) : undefined;
  const track = flags.track as BenchmarkTrack | undefined;
  const ids = flags.tasks ? new Set(flags.tasks.split(",").map((s) => s.trim())) : undefined;

  if (command === "validate") {
    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const audit = validateDataset(tasks);
    if (!audit.passed) {
      console.error(
        `Dataset validation FAILED (${audit.errors.length} issue(s) across ${audit.checkedTasks} tasks):`,
      );
      for (const err of audit.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    if (flags["write-manifest"] === "true") {
      const manifest = buildDatasetManifest(datasetDir, "1.0.0");
      const outPath = path.join(datasetDir, "manifest.json");
      fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
      console.log(`Updated dataset manifest -> ${outPath}`);
    } else if (flags["verify-manifest"] !== "false") {
      const check = verifyDatasetManifest(datasetDir);
      if (!check.passed) {
        console.error("Manifest SHA-256 verification FAILED:");
        for (const err of check.errors) console.error(`  - ${err}`);
        process.exit(1);
      }
    }
    console.log(
      `Dataset validation PASSED: ${audit.checkedTasks} tasks verified (schema + manifest SHA-256 + planted defects + gold 100% + anti-gaming).`,
    );
    return;
  }

  if (command === "eval") {
    if (flags["allow-unverified"] !== "true") {
      const check = verifyDatasetManifest(datasetDir);
      if (!check.passed) {
        console.error(
          `Dataset manifest integrity check failed (pass --allow-unverified to bypass):\n  - ${check.errors.join("\n  - ")}`,
        );
        process.exit(1);
      }
    }

    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const regime: ToolRegime =
      flags.regime === "primitive_only" ? "primitive_only" : "full_dsl";
    const exportArtifacts = flags["export-artifacts"] === "true";
    const isolated = flags.isolated === "true";

    const workPairs: Array<{
      readonly taskId: string;
      readonly sampleId: number;
      readonly submission: ChiselBenchSubmission;
    }> = [];
    let predictions: PredictionRecord[] | undefined;
    let label = "custom";

    if (flags.predictions) {
      const rawRows = readJsonl<unknown>(path.resolve(flags.predictions));
      predictions = [];
      for (let i = 0; i < rawRows.length; i++) {
        const check = validatePredictionRecord(rawRows[i], i);
        if (!check.valid || !check.data) {
          throw new Error(`Invalid predictions.jsonl:\n  - ${check.errors.join("\n  - ")}`);
        }
        predictions.push(check.data);
        if (taskById.has(check.data.instance_id)) {
          workPairs.push({
            taskId: check.data.instance_id,
            sampleId: check.data.sample_id ?? 0,
            submission: check.data.submission,
          });
        }
      }
      label = predictions[0]?.model ?? path.basename(flags.predictions, ".jsonl");
    } else if (flags.baseline === "reference") {
      for (const t of tasks) {
        workPairs.push({ taskId: t.id, sampleId: 0, submission: t.referenceSubmission });
      }
      label = "reference-gold";
    } else if (flags.baseline === "naive") {
      for (const t of tasks) {
        workPairs.push({
          taskId: t.id,
          sampleId: 0,
          submission: {
            taskId: t.id,
            modelId: "naive-box-baseline",
            mode: "replace",
            script: `voxel.setElementName("walls"); voxel.drawBox([0, 0, 0], [6, 4, 6], "stone", true);`,
          },
        });
      }
      label = "naive-box-baseline";
    } else {
      console.error("Error: `eval` requires --baseline=reference|naive or --predictions=<file.jsonl>");
      process.exit(1);
    }

    const runDir = flags["run-dir"] ? path.resolve(flags["run-dir"]) : undefined;
    const evalConcurrency = flags.concurrency ? Math.max(1, Math.min(16, Number(flags.concurrency))) : undefined;
    const withSimilarity = flags["with-similarity"] === "true";
    const keepFinalEntries = Boolean((runDir && exportArtifacts) || withSimilarity);
    const rawRecords = isolated
      ? await evaluateBatchIsolated(
          workPairs.map((pair) => ({ task: taskById.get(pair.taskId)!, submission: pair.submission })),
          { regime, keepFinalEntries, ...(evalConcurrency ? { concurrency: evalConcurrency } : {}) },
        )
      : workPairs.map((pair) =>
          ChiselEnv.evaluateSubmission(taskById.get(pair.taskId)!, pair.submission, {
            regime,
            keepFinalEntries,
          }),
        );
    const refEntriesCache = new Map<string, readonly VoxelSceneEntry[]>();
    const records: EvaluationRecord[] = [];
    for (let i = 0; i < workPairs.length; i++) {
      const pair = workPairs[i]!;
      let rec: EvaluationRecord = { ...rawRecords[i]!, sample_id: pair.sampleId };
      if (withSimilarity && rec.executed && rec.finalEntries) {
        let refEntries = refEntriesCache.get(pair.taskId);
        if (!refEntries) {
          const refEnv = new ChiselEnv({ regime: "full_dsl" });
          const task = taskById.get(pair.taskId)!;
          refEnv.reset(task);
          refEnv.applySubmission(task.referenceSubmission);
          refEntries = refEnv.getEntries();
          refEntriesCache.set(pair.taskId, refEntries);
        }
        rec = {
          ...rec,
          spatialSimilarity: computeSpatialSimilarity(rec.finalEntries, refEntries),
        };
      }
      if (runDir && exportArtifacts && rec.finalEntries) {
        const artId = pair.sampleId > 0 ? `${pair.taskId}__s${pair.sampleId}` : pair.taskId;
        writeEvaluationArtifacts(runDir, artId, rec.finalEntries);
      }
      records.push(stripEntriesForStorage(rec));
    }
    if (withSimilarity) {
      const sims = records
        .map((r) => r.spatialSimilarity)
        .filter((s): s is NonNullable<EvaluationRecord["spatialSimilarity"]> => Boolean(s));
      if (sims.length > 0) {
        const mean = (fn: (s: (typeof sims)[number]) => number) =>
          Math.round((sims.reduce((a, b) => a + fn(b), 0) / sims.length) * 1000) / 1000;
        console.log(
          `Spatial Similarity vs Gold (${sims.length} tasks): 3D IoU=${mean((s) => s.occupancyIoU)} | Ortho IoU=${mean((s) => s.orthoViewIoU)} | Chamfer=${mean((s) => s.surfaceChamferDist)} | PaletteCos=${mean((s) => s.paletteCosineSim)}`,
        );
      }
    }

    const summary = summarizeEvaluations(records, { label, regime });
    const stats = computeExtendedStats(records, predictions);
    const md = formatSummaryMarkdown(summary, records);
    console.log(md);
    console.log(
      `\n95% Wilson CI (Strict Pass): [${stats.wilson95CI[0]}%, ${stats.wilson95CI[1]}%]`,
    );
    if (stats.passAtK) {
      console.log(
        `Unbiased pass@k: ${Object.entries(stats.passAtK)
          .map(([k, v]) => `${k}=${v}%`)
          .join(", ")}`,
      );
    }

    if (runDir) {
      const fingerprint = captureReproducibilityFingerprint(hashDatasetManifest(datasetDir));
      writeRunManifest(runDir, {
        benchmarkName: "ChiselBench",
        benchmarkVersion: "1.0.0",
        mode: isolated ? "offline-eval-isolated" : "offline-eval",
        label,
        regime,
        taskCount: records.length,
        fingerprint,
        evaluatedAt: new Date().toISOString(),
      });
      writeJsonl(path.join(runDir, "evaluations.jsonl"), records);
      writeRunSummary(runDir, summary, md);
      fs.writeFileSync(
        path.join(runDir, "stats.json"),
        `${JSON.stringify(stats, null, 2)}\n`,
        "utf8",
      );
      console.log(`Saved run outputs -> ${runDir}`);
    }
    return;
  }

  if (command === "run") {
    if (flags["allow-unverified"] !== "true") {
      const check = verifyDatasetManifest(datasetDir);
      if (!check.passed) {
        console.error(
          `Dataset manifest integrity check failed before inference (pass --allow-unverified to bypass):\n  - ${check.errors.join("\n  - ")}`,
        );
        process.exit(1);
      }
    }
    const apiKey = process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY ?? "";
    if (!apiKey) {
      console.error("Error: Set DEEPSEEK_API_KEY or OPENAI_API_KEY in environment.");
      process.exit(1);
    }
    const baseUrl =
      flags["base-url"] ??
      process.env.OPENAI_BASE_URL ??
      (process.env.DEEPSEEK_API_KEY ? "https://api.deepseek.com/v1" : "https://api.openai.com/v1");
    const model = flags.model ?? "deepseek-chat";
    const regime: ToolRegime =
      flags.regime === "primitive_only" ? "primitive_only" : "full_dsl";
    const feedback: FeedbackRegime =
      flags.feedback === "lint_only" || flags.feedback === "lint_slice2d"
        ? flags.feedback
        : "single_shot";
    const agentMode: AgentMode =
      flags["agent-mode"] === "tool_calling" ? "tool_calling" : "json_loop";
    const maxTurns =
      feedback === "single_shot" && agentMode === "json_loop"
        ? 1
        : Math.max(1, Math.min(12, Number(flags["max-turns"] ?? 4)));
    const maxTokens = Math.max(256, Math.min(4096, Number(flags["max-tokens"] ?? 3000)));
    const concurrency = Math.max(1, Math.min(8, Number(flags.concurrency ?? 1)));
    const nSamples = Math.max(1, Math.min(10, Number(flags["n-samples"] ?? 1)));
    const runId =
      flags["run-id"] ??
      `${model.replace(/[^a-z0-9_-]+/gi, "_")}_${agentMode}_${regime}_${feedback}`;
    const runDir = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      "../../../runs",
      runId,
    );

    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const res = await runOpenAiAgentBenchmark({
      tasks,
      datasetManifestHash: hashDatasetManifest(datasetDir),
      runDir,
      apiKey,
      baseUrl,
      model,
      agentMode,
      regime,
      feedback,
      maxTurns,
      maxTokens,
      nSamples,
      concurrency,
      resume: flags.resume === "true",
      exportArtifacts: flags["export-artifacts"] === "true",
      isolatedEval: flags.isolated === "true",
    });
    console.log(res.markdown);
    console.log(`\nSaved predictions -> ${res.predictionsPath}`);
    console.log(`Saved evaluations -> ${res.evaluationsPath}`);
    return;
  }

  if (command === "report") {
    if (!flags["run-dir"]) {
      console.error("Error: `report` requires --run-dir=<runs/xxx>");
      process.exit(1);
    }
    const runDir = path.resolve(flags["run-dir"]);
    const records = readJsonl<EvaluationRecord>(path.join(runDir, "evaluations.jsonl"));
    if (records.length === 0) {
      console.error(`No evaluation records found in ${runDir}/evaluations.jsonl`);
      process.exit(1);
    }
    const regime = records[0]!.regime;
    const existingSummaryPath = path.join(runDir, "summary.json");
    const existingLabel = fs.existsSync(existingSummaryPath)
      ? (JSON.parse(fs.readFileSync(existingSummaryPath, "utf8")) as Partial<BenchmarkRunSummary>).label
      : undefined;
    const label = existingLabel ?? path.basename(runDir);
    const predictionsPath = path.join(runDir, "predictions.jsonl");
    const predictions = fs.existsSync(predictionsPath)
      ? readJsonl<PredictionRecord>(predictionsPath)
      : undefined;
    const summary = summarizeEvaluations(records, { label, regime });
    const stats = computeExtendedStats(records, predictions);
    const md = formatSummaryMarkdown(summary, records);
    writeRunSummary(runDir, summary, md);
    fs.writeFileSync(path.join(runDir, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`, "utf8");
    console.log(md);
    return;
  }

  if (command === "compare") {
    if (!flags["run-a"] || !flags["run-b"]) {
      console.error("Error: `compare` requires --run-a=<runs/a> and --run-b=<runs/b>");
      process.exit(1);
    }
    const dirA = path.resolve(flags["run-a"]);
    const dirB = path.resolve(flags["run-b"]);
    const recA = readJsonl<EvaluationRecord>(path.join(dirA, "evaluations.jsonl"));
    const recB = readJsonl<EvaluationRecord>(path.join(dirB, "evaluations.jsonl"));
    const cmp = compareRuns(path.basename(dirA), recA, path.basename(dirB), recB);
    const md = formatComparisonMarkdown(cmp);
    console.log(md);
    if (flags.output) {
      const outPath = path.resolve(flags.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${md}\n`, "utf8");
      console.log(`\nSaved comparison -> ${outPath}`);
    }
    return;
  }

  if (command === "leaderboard") {
    const runsDir = flags["runs-dir"]
      ? path.resolve(flags["runs-dir"])
      : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../runs");
    if (!fs.existsSync(runsDir)) {
      console.error(`Runs directory not found: ${runsDir}`);
      process.exit(1);
    }
    const entries: LeaderboardEntry[] = [];
    for (const dirent of fs.readdirSync(runsDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const dir = path.join(runsDir, dirent.name);
      const summaryPath = path.join(dir, "summary.json");
      if (!fs.existsSync(summaryPath)) continue;
      const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8")) as BenchmarkRunSummary;
      const statsPath = path.join(dir, "stats.json");
      const stats = fs.existsSync(statsPath)
        ? (JSON.parse(fs.readFileSync(statsPath, "utf8")) as ExtendedRunStats)
        : undefined;
      const vlmPath = path.join(dir, "vlm_judge.json");
      const vlmGatedAesthetic = fs.existsSync(vlmPath)
        ? (JSON.parse(fs.readFileSync(vlmPath, "utf8")) as VlmRunJudgeSummary).meanGatedAesthetic
        : undefined;
      entries.push({ runId: dirent.name, summary, stats, ...(vlmGatedAesthetic !== undefined ? { vlmGatedAesthetic } : {}) });
    }
    const md = formatLeaderboardMarkdown(entries);
    console.log(md);
    if (flags.output) {
      const outPath = path.resolve(flags.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${md}\n`, "utf8");
      console.log(`\nSaved leaderboard -> ${outPath}`);
    }
    return;
  }

  if (command === "check-predictions") {
    if (!flags.predictions) {
      console.error("Error: `check-predictions` requires --predictions=<file.jsonl>");
      process.exit(1);
    }
    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const rawRows = readJsonl<unknown>(path.resolve(flags.predictions));
    const audit = auditPredictionsRows(rawRows, tasks);
    for (const w of audit.warnings) console.warn(`WARN: ${w}`);
    if (!audit.passed) {
      console.error(`Predictions check FAILED (${audit.errors.length} issue(s)):`);
      for (const e of audit.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    console.log(
      `Predictions check PASSED: ${audit.rowCount} rows covering ${audit.uniqueInstances}/${tasks.length} tasks (schema + uniqueness + task_hash verified).`,
    );
    return;
  }

  if (command === "inspect-run") {
    if (!flags["run-dir"]) {
      console.error("Error: `inspect-run` requires --run-dir=<runs/xxx>");
      process.exit(1);
    }
    const runDir = path.resolve(flags["run-dir"]);
    const manifestPath = path.join(runDir, "manifest.json");
    const summaryPath = path.join(runDir, "summary.json");
    const statsPath = path.join(runDir, "stats.json");
    if (fs.existsSync(manifestPath)) {
      console.log("=== Run Manifest ===");
      console.log(fs.readFileSync(manifestPath, "utf8").trim());
    }
    if (fs.existsSync(summaryPath)) {
      const s = JSON.parse(fs.readFileSync(summaryPath, "utf8")) as BenchmarkRunSummary;
      console.log(
        `\n=== Summary (${s.label}) ===\nStrict Pass: ${s.overall.strictPassRate}% | ESR: ${s.overall.esrRate}% | Composite: ${s.overall.meanComposite}`,
      );
    }
    if (fs.existsSync(statsPath)) {
      console.log("\n=== Extended Stats ===");
      console.log(fs.readFileSync(statsPath, "utf8").trim());
    }
    const trajDir = path.join(runDir, "trajectories");
    if (fs.existsSync(trajDir)) {
      const evalsPath = path.join(runDir, "evaluations.jsonl");
      const evals = fs.existsSync(evalsPath) ? readJsonl<EvaluationRecord>(evalsPath) : [];
      const trajMap = new Map<string, TrajectoryStep[]>();
      for (const file of fs.readdirSync(trajDir).sort()) {
        if (!file.endsWith(".jsonl")) continue;
        trajMap.set(file.replace(/\.jsonl$/, ""), readJsonl<TrajectoryStep>(path.join(trajDir, file)));
      }
      if (trajMap.size > 0) {
        const analytics = analyzeRunTrajectories(trajMap, evals);
        const { episodes: _episodes, ...overview } = analytics;
        console.log("\n=== Trajectory Analytics ===");
        console.log(JSON.stringify(overview, null, 2));
      }
    }
    if (flags.task) {
      const trajPath = path.join(trajDir, `${flags.task}.jsonl`);
      if (!fs.existsSync(trajPath)) {
        console.error(`No trajectory file found at ${trajPath}`);
        process.exit(1);
      }
      const steps = readJsonl<TrajectoryStep>(trajPath);
      console.log(`\n=== Trajectory (${flags.task}, ${steps.length} steps) ===`);
      for (const st of steps) {
        console.log(`[step ${st.step}] ${st.tool} ok=${st.ok} voxels=${st.voxelCount} -> ${st.observation.split("\n")[0]}`);
      }
    }
    return;
  }

  if (command === "export-dataset") {
    const outPath = flags.output
      ? path.resolve(flags.output)
      : path.join(datasetDir, "instances.jsonl");
    const res = exportDatasetJsonl(datasetDir, outPath);
    console.log(`Exported ${res.count} tasks -> ${res.outputPath}`);
    return;
  }

  if (command === "export-latex") {
    const runsDir = flags["runs-dir"]
      ? path.resolve(flags["runs-dir"])
      : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../runs");
    if (!fs.existsSync(runsDir)) {
      console.error(`Runs directory not found: ${runsDir}`);
      process.exit(1);
    }
    const entries: LeaderboardEntry[] = [];
    for (const dirent of fs.readdirSync(runsDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const dir = path.join(runsDir, dirent.name);
      const summaryPath = path.join(dir, "summary.json");
      if (!fs.existsSync(summaryPath)) continue;
      const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8")) as BenchmarkRunSummary;
      const statsPath = path.join(dir, "stats.json");
      const stats = fs.existsSync(statsPath)
        ? (JSON.parse(fs.readFileSync(statsPath, "utf8")) as ExtendedRunStats)
        : undefined;
      const vlmPath = path.join(dir, "vlm_judge.json");
      const vlmGatedAesthetic = fs.existsSync(vlmPath)
        ? (JSON.parse(fs.readFileSync(vlmPath, "utf8")) as VlmRunJudgeSummary).meanGatedAesthetic
        : undefined;
      entries.push({
        runId: dirent.name,
        summary,
        stats,
        ...(vlmGatedAesthetic !== undefined ? { vlmGatedAesthetic } : {}),
      });
    }
    const tex = `${exportLeaderboardLatex(entries)}\n${exportTrackBreakdownLatex(entries)}`;
    if (flags.output) {
      const outPath = path.resolve(flags.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, tex, "utf8");
      console.log(`Exported LaTeX tables (${entries.length} runs) -> ${outPath}`);
    } else {
      console.log(tex);
    }
    return;
  }

  if (command === "judge") {
    if (!flags["run-dir"]) {
      console.error("Error: `judge` requires --run-dir=<runs/xxx>");
      process.exit(1);
    }
    const apiKey = process.env.OPENAI_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? "";
    if (!apiKey) {
      console.error("Error: Set OPENAI_API_KEY in environment for VLM judge.");
      process.exit(1);
    }
    const runDir = path.resolve(flags["run-dir"]);
    const baseUrl = flags["base-url"] ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
    const model = flags.model ?? "gpt-4o-mini";
    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const evaluations = readJsonl<EvaluationRecord>(path.join(runDir, "evaluations.jsonl"));
    const result = await judgeSingleRunWithVlm({
      runDir,
      tasks,
      evaluations,
      client: { apiKey, baseUrl, model },
    });
    const outPath = path.join(runDir, "vlm_judge.json");
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
    console.log(
      `VLM Judge (${model}, ${result.judgedTasks} tasks): Raw Aesthetic=${result.meanRawAesthetic} | Hierarchically Gated=${result.meanGatedAesthetic} -> ${outPath}`,
    );
    return;
  }

  if (command === "judge-pairwise") {
    if (!flags["run-a"] || !flags["run-b"]) {
      console.error("Error: `judge-pairwise` requires --run-a=<runs/a> and --run-b=<runs/b>");
      process.exit(1);
    }
    const apiKey = process.env.OPENAI_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? "";
    if (!apiKey) {
      console.error("Error: Set OPENAI_API_KEY in environment for VLM pairwise judge.");
      process.exit(1);
    }
    const runDirA = path.resolve(flags["run-a"]);
    const runDirB = path.resolve(flags["run-b"]);
    const baseUrl = flags["base-url"] ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
    const model = flags.model ?? "gpt-4o-mini";
    const tasks = loadDatasetTasks({ datasetDir, split, track, ids });
    const result = await judgePairwiseRunsWithVlm({
      labelA: path.basename(runDirA),
      runDirA,
      labelB: path.basename(runDirB),
      runDirB,
      tasks,
      client: { apiKey, baseUrl, model },
    });
    if (flags.output) {
      const outPath = path.resolve(flags.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
    }
    console.log(
      `VLM Pairwise (${model}, ${result.comparedTasks} pairs): ${result.labelA} ${result.winsA}W (Elo ${result.eloA}) vs ${result.labelB} ${result.winsB}W (Elo ${result.eloB}), ${result.ties}T | Position Consistency=${result.positionConsistencyPct}%`,
    );
    return;
  }

  if (command === "serve-env") {
    const regime: ToolRegime =
      flags.regime === "primitive_only" ? "primitive_only" : "full_dsl";
    const feedback: FeedbackRegime =
      flags.feedback === "single_shot" || flags.feedback === "lint_only"
        ? flags.feedback
        : "lint_slice2d";
    startStdioEnvServer({ datasetDir, regime, feedback });
    return;
  }

  if (command === "synthesize") {
    if (!flags.blueprint || !flags.id) {
      console.error(
        "Error: `synthesize` requires --blueprint=<file.schem|.litematic> and --id=<task_id>",
      );
      process.exit(1);
    }
    const faults = (flags.faults ?? "floating_cluster,roof_leak")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean) as FaultKind[];
    const difficulty = (flags.difficulty ?? "medium") as TaskDifficulty;
    const taskSplit = (flags.split === "dev" ? "dev" : "test") as DatasetSplit;
    const seed = Number(flags.seed ?? 42);
    const outDir = path.join(datasetDir, "tasks", "spatial_repair", flags.id);

    const synthesized = synthesizeRepairTaskFromBlueprintFile(path.resolve(flags.blueprint), {
      id: flags.id,
      title: flags.title ?? `Synthesized Blueprint Repair (${flags.id})`,
      difficulty,
      split: taskSplit,
      faults,
      seed,
      outputTaskDir: outDir,
    });
    console.log(`Synthesized .schem repair task -> ${synthesized.taskDir}`);
    return;
  }

  if (command === "matrix") {
    if (!flags.config) {
      console.error("Error: `matrix` requires --config=<experiments/matrix.json>");
      process.exit(1);
    }
    if (flags["allow-unverified"] !== "true") {
      const check = verifyDatasetManifest(datasetDir);
      if (!check.passed) {
        console.error(
          `Dataset manifest integrity check failed (pass --allow-unverified to bypass):\n  - ${check.errors.join("\n  - ")}`,
        );
        process.exit(1);
      }
    }
    const configPath = path.resolve(flags.config);
    const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as ExperimentMatrixConfig;
    const apiKey = process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY ?? undefined;
    const defaultBaseUrl =
      flags["base-url"] ??
      process.env.OPENAI_BASE_URL ??
      (process.env.DEEPSEEK_API_KEY ? "https://api.deepseek.com/v1" : "https://api.openai.com/v1");
    const res = await runExperimentMatrix(config, {
      datasetDir,
      datasetManifestHash: hashDatasetManifest(datasetDir),
      ...(flags["output-dir"] ? { outputDir: path.resolve(flags["output-dir"]) } : {}),
      ...(apiKey ? { apiKey } : {}),
      defaultBaseUrl,
      dryRun: flags["dry-run"] === "true",
      resume: flags.resume !== "false",
    });
    console.log(res.leaderboardMarkdown);
    if (flags["dry-run"] !== "true") {
      console.log(`\nSaved matrix outputs -> ${res.outputDir}`);
    }
    return;
  }

  console.error(`Unknown command: "${command}"`);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
