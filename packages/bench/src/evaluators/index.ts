import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import type { VoxelLintReport } from "../engine/voxel/linter.ts";
import type {
  BenchmarkRunSummary,
  BenchmarkTrack,
  ChiselBenchTask,
  EvaluationRecord,
  FailureTag,
  ToolRegime,
  TrackSummary,
} from "../schema/types.ts";
import { runStructuralLint, scoreStructuralLint } from "./structural-lint.ts";
import { evaluateFunctionalFeatures } from "./functional-features.ts";
import { evaluateRoomTopology } from "./room-topology.ts";
import { evaluateEditLocality } from "./edit-locality.ts";
import { evaluateGeometricRichness } from "./geometric-richness.ts";

export {
  countLintDefects,
  runStructuralLint,
  scoreStructuralLint,
  validateToolRegime,
  verifyExpectedInitialDefects,
} from "./structural-lint.ts";
export {
  bareBlockId,
  computeBoundingBox,
  evaluateFunctionalFeatures,
  isLightSourceBlock,
} from "./functional-features.ts";
export { evaluateRoomTopology } from "./room-topology.ts";
export { evaluateEditLocality } from "./edit-locality.ts";
export { evaluateGeometricRichness } from "./geometric-richness.ts";

export function evaluateScene(params: {
  readonly task: ChiselBenchTask;
  readonly regime: ToolRegime;
  readonly finalEntries: readonly VoxelSceneEntry[];
  readonly executionMs: number;
  readonly initialEntries?: readonly VoxelSceneEntry[];
  readonly initialLint?: VoxelLintReport;
  readonly keepFinalEntries?: boolean;
}): EvaluationRecord {
  const { task, regime, finalEntries, executionMs, initialEntries, initialLint } = params;
  const isEditTask = task.track === "spatial_repair" || task.track === "modular_edit";

  const lint = runStructuralLint(finalEntries, task.constraints);
  const { tsiScore, failureTags: lintTags } = scoreStructuralLint(lint);
  const feat = evaluateFunctionalFeatures(finalEntries, lint, task.constraints);
  const room = evaluateRoomTopology(finalEntries, task.constraints);
  const geometricRichness = evaluateGeometricRichness(finalEntries);

  const agsChecks =
    task.constraints.minAgsScore !== undefined
      ? [
          {
            evaluator: "geometric_richness",
            name: "minAgsScore",
            passed: geometricRichness.agsScore >= task.constraints.minAgsScore,
            actual: geometricRichness.agsScore,
            expected: `>= ${task.constraints.minAgsScore}`,
          },
        ]
      : [];

  const allChecks = [...feat.checks, ...room.checks, ...agsChecks];
  const passedChecks = allChecks.filter((c) => c.passed).length;
  const fcsScore =
    allChecks.length === 0 ? 100 : Math.round((passedChecks / allChecks.length) * 1000) / 10;
  const allConstraintsPassed = allChecks.every((c) => c.passed);

  const tagSet = new Set<FailureTag>([...lintTags, ...feat.failureTags, ...room.failureTags]);
  if (geometricRichness.isMinimalBox || agsChecks.some((c) => !c.passed)) {
    tagSet.add("minimal_box");
  }

  let editLocality = undefined;
  let elpScore: number | undefined = undefined;
  let editLocalityPassed = true;

  if (isEditTask && initialEntries && initialLint) {
    const elp = evaluateEditLocality(
      initialEntries,
      finalEntries,
      initialLint,
      lint,
      task.constraints,
    );
    editLocality = elp.report;
    elpScore = elp.elpScore;
    editLocalityPassed = elp.passed;
    for (const t of elp.failureTags) tagSet.add(t);
  }

  const compositeScore =
    isEditTask && elpScore !== undefined
      ? Math.round((10 + 0.3 * tsiScore + 0.25 * fcsScore + 0.35 * elpScore) * 10) / 10
      : Math.round((10 + 0.45 * tsiScore + 0.45 * fcsScore) * 10) / 10;

  const strictPass = lint.passed && allConstraintsPassed && editLocalityPassed;

  return {
    instance_id: task.id,
    task_hash: task.contentHash,
    title: task.title,
    track: task.track,
    difficulty: task.difficulty,
    regime,
    executed: true,
    executionMs,
    voxelCount: lint.totalVoxels,
    uniqueMaterials: feat.uniqueMaterials,
    bbox: feat.bbox,
    lint,
    roomTopology: room.report,
    ...(editLocality ? { editLocality } : {}),
    geometricRichness,
    constraintChecks: allChecks,
    failureTags: Array.from(tagSet),
    esr: 1,
    tsiScore,
    fcsScore,
    ...(elpScore !== undefined ? { elpScore } : {}),
    agsScore: geometricRichness.agsScore,
    compositeScore,
    strictPass,
    ...(params.keepFinalEntries ? { finalEntries } : {}),
  };
}

export function buildFailedEvaluation(params: {
  readonly task: ChiselBenchTask;
  readonly regime: ToolRegime;
  readonly error: string;
  readonly executionMs?: number;
}): EvaluationRecord {
  const { task, regime, error } = params;
  const isEditTask = task.track === "spatial_repair" || task.track === "modular_edit";
  const isRegimeError = error.includes("forbids high-level DSL");
  return {
    instance_id: task.id,
    task_hash: task.contentHash,
    title: task.title,
    track: task.track,
    difficulty: task.difficulty,
    regime,
    executed: false,
    executionError: error,
    executionMs: params.executionMs ?? 0,
    voxelCount: 0,
    uniqueMaterials: 0,
    constraintChecks: [],
    failureTags: [isRegimeError ? "regime_violation" : "execution_error"],
    esr: 0,
    tsiScore: 0,
    fcsScore: 0,
    ...(isEditTask ? { elpScore: 0 } : {}),
    agsScore: 0,
    compositeScore: 0,
    strictPass: false,
  };
}

function avg(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

export function summarizeEvaluations(
  records: readonly EvaluationRecord[],
  meta: { readonly label: string; readonly regime: ToolRegime },
): BenchmarkRunSummary {
  const tracks: readonly BenchmarkTrack[] = [
    "arch_gen",
    "spatial_repair",
    "modular_edit",
    "organic_sculpt",
  ];
  const byTrack: TrackSummary[] = [];

  for (const track of tracks) {
    const group = records.filter((r) => r.track === track);
    if (group.length === 0) continue;
    const elpVals = group.map((r) => r.elpScore).filter((v): v is number => v !== undefined);
    const agsVals = group.map((r) => r.agsScore).filter((v): v is number => v !== undefined);
    byTrack.push({
      track,
      taskCount: group.length,
      esrRate: avg(group.map((r) => r.esr * 100)),
      strictPassRate: avg(group.map((r) => (r.strictPass ? 100 : 0))),
      meanTsi: avg(group.map((r) => r.tsiScore)),
      meanFcs: avg(group.map((r) => r.fcsScore)),
      ...(elpVals.length > 0 ? { meanElp: avg(elpVals) } : {}),
      ...(agsVals.length > 0 ? { meanAgs: avg(agsVals) } : {}),
      meanComposite: avg(group.map((r) => r.compositeScore)),
    });
  }

  const allElp = records.map((r) => r.elpScore).filter((v): v is number => v !== undefined);
  const allAgs = records.map((r) => r.agsScore).filter((v): v is number => v !== undefined);
  const failureTaxonomy: Record<string, number> = {};
  for (const r of records) {
    for (const tag of r.failureTags) {
      failureTaxonomy[tag] = (failureTaxonomy[tag] ?? 0) + 1;
    }
  }

  return {
    benchmarkName: "ChiselBench",
    benchmarkVersion: "1.0.0",
    timestamp: new Date().toISOString(),
    label: meta.label,
    regime: meta.regime,
    taskCount: records.length,
    overall: {
      esrRate: avg(records.map((r) => r.esr * 100)),
      strictPassRate: avg(records.map((r) => (r.strictPass ? 100 : 0))),
      meanTsi: avg(records.map((r) => r.tsiScore)),
      meanFcs: avg(records.map((r) => r.fcsScore)),
      ...(allElp.length > 0 ? { meanElp: avg(allElp) } : {}),
      ...(allAgs.length > 0 ? { meanAgs: avg(allAgs) } : {}),
      meanComposite: avg(records.map((r) => r.compositeScore)),
    },
    byTrack,
    failureTaxonomy,
  };
}

export function formatSummaryMarkdown(
  summary: BenchmarkRunSummary,
  records: readonly EvaluationRecord[],
): string {
  const lines: string[] = [
    `# ChiselBench v${summary.benchmarkVersion} Evaluation Report`,
    `- **Run Label**: \`${summary.label}\` | **Tool Regime**: \`${summary.regime}\` | **Tasks**: ${summary.taskCount}`,
    `- **Overall**: ESR ${summary.overall.esrRate}% | Strict Pass ${summary.overall.strictPassRate}% | TSI ${summary.overall.meanTsi} | FCS ${summary.overall.meanFcs}${summary.overall.meanElp !== undefined ? ` | ELP ${summary.overall.meanElp}` : ""}${summary.overall.meanAgs !== undefined ? ` | AGS ${summary.overall.meanAgs}` : ""} | **Composite ${summary.overall.meanComposite}**`,
    "",
    "## Track Breakdown",
    "| Track | Tasks | ESR (%) | Strict Pass (%) | TSI | FCS | ELP | AGS | Composite |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const t of summary.byTrack) {
    lines.push(
      `| \`${t.track}\` | ${t.taskCount} | ${t.esrRate} | ${t.strictPassRate} | ${t.meanTsi} | ${t.meanFcs} | ${t.meanElp ?? "—"} | ${t.meanAgs ?? "—"} | **${t.meanComposite}** |`,
    );
  }

  const taxEntries = Object.entries(summary.failureTaxonomy).sort((a, b) => b[1] - a[1]);
  if (taxEntries.length > 0) {
    lines.push(
      "",
      "## Failure Taxonomy",
      taxEntries.map(([k, v]) => `- \`${k}\`: ${v}`).join("\n"),
    );
  }

  lines.push(
    "",
    "## Per-Task Results",
    "| Instance ID | Track | Pass | Voxels | TSI | FCS | ELP | AGS | Composite | Tags / Notes |",
    "| --- | --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );

  for (const r of records) {
    const cleanErr = (r.executionError ?? "unknown")
      .replace(/[\r\n|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    const notes = !r.executed
      ? `ERR: ${cleanErr}`
      : r.failureTags.length > 0
        ? r.failureTags.join(", ")
        : "OK";
    lines.push(
      `| \`${r.instance_id}\` | \`${r.track}\` | ${r.strictPass ? "PASS" : "FAIL"} | ${r.voxelCount} | ${r.tsiScore} | ${r.fcsScore} | ${r.elpScore ?? "—"} | ${r.agsScore ?? "—"} | **${r.compositeScore}** | ${notes} |`,
    );
  }

  return lines.join("\n");
}
