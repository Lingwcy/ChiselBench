import { execSync } from "node:child_process";
import os from "node:os";
import type {
  BenchmarkRunSummary,
  EvaluationRecord,
  PredictionRecord,
  TaskDifficulty,
} from "../schema/types.ts";

export type ReproducibilityFingerprint = {
  readonly nodeVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly gitCommit: string;
  readonly gitDirty: boolean;
  readonly datasetManifestHash: string;
  readonly evaluatorVersion: string;
};

export type DifficultySummary = {
  readonly difficulty: TaskDifficulty;
  readonly taskCount: number;
  readonly strictPassRate: number;
  readonly meanComposite: number;
};

export type EfficiencySummary = {
  readonly totalPromptTokens: number;
  readonly totalCompletionTokens: number;
  readonly meanTurns: number;
  readonly meanInspectCalls: number;
  readonly meanUndoCalls: number;
  readonly medianLatencyMs: number;
  readonly passAt1Rate: number;
  readonly estimatedCostUsd?: number;
};

export type ExtendedRunStats = {
  readonly wilson95CI: readonly [number, number];
  readonly byDifficulty: readonly DifficultySummary[];
  /** Unbiased Chen et al. (2021) pass@k estimates (%) when multiple samples per task exist. */
  readonly passAtK?: Readonly<Record<string, number>>;
  readonly efficiency?: EfficiencySummary;
};

/**
 * Default approximate per-1M-token USD pricing table for cost awareness.
 */
const MODEL_PRICING_PER_1M: Readonly<Record<string, readonly [number, number]>> = {
  "deepseek-chat": [0.27, 1.1],
  "deepseek-reasoner": [0.55, 2.19],
  "gpt-4o": [2.5, 10.0],
  "gpt-4o-mini": [0.15, 0.6],
  "claude-3-7-sonnet": [3.0, 15.0],
};

export function estimateTokenCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number | undefined {
  const key = Object.keys(MODEL_PRICING_PER_1M).find((k) =>
    model.toLowerCase().includes(k),
  );
  if (!key) return undefined;
  const [inRate, outRate] = MODEL_PRICING_PER_1M[key]!;
  return Math.round(((promptTokens * inRate + completionTokens * outRate) / 1_000_000) * 10000) / 10000;
}

/**
 * Captures git commit, dirty state, Node version, and platform for SWE-bench-grade auditability.
 */
export function captureReproducibilityFingerprint(
  datasetManifestHash: string,
  cwd: string = process.cwd(),
): ReproducibilityFingerprint {
  let gitCommit = "unknown";
  let gitDirty = false;
  try {
    gitCommit = execSync("git rev-parse --short HEAD", { cwd, stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    const status = execSync("git status --porcelain", { cwd, stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    gitDirty = status.length > 0;
  } catch {
    // Non-git environment
  }
  return {
    nodeVersion: process.version,
    platform: os.platform(),
    arch: os.arch(),
    gitCommit,
    gitDirty,
    datasetManifestHash,
    evaluatorVersion: "1.0.0",
  };
}

/**
 * Unbiased pass@k estimator from Chen et al. (2021) "Evaluating Large Language Models Trained on Code":
 *   pass@k = 1 - C(n - c, k) / C(n, k)
 * Returns a probability in `[0, 1]`.
 */
export function estimatePassAtK(n: number, c: number, k: number): number {
  if (n <= 0 || k <= 0 || c <= 0) return 0;
  if (n - c < k) return 1;
  let prod = 1;
  for (let i = 0; i < k; i++) {
    prod *= (n - c - i) / (n - i);
  }
  return 1 - prod;
}

/**
 * Computes Wilson score 95% confidence interval for binary strict-pass rate (%).
 */
export function wilson95IntervalPercent(passes: number, total: number): readonly [number, number] {
  if (total <= 0) return [0, 0];
  const z = 1.959963984540054;
  const p = passes / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  const lo = Math.max(0, Math.round((center - margin) * 1000) / 10);
  const hi = Math.min(100, Math.round((center + margin) * 1000) / 10);
  return [lo, hi];
}

function avg(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

function median(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : Math.round(sorted[mid]!);
}

export function computeExtendedStats(
  evaluations: readonly EvaluationRecord[],
  predictions?: readonly PredictionRecord[],
): ExtendedRunStats {
  const passes = evaluations.filter((e) => e.strictPass).length;
  const wilson95CI = wilson95IntervalPercent(passes, evaluations.length);

  const difficulties: readonly TaskDifficulty[] = ["easy", "medium", "hard"];
  const byDifficulty: DifficultySummary[] = [];
  for (const d of difficulties) {
    const group = evaluations.filter((e) => e.difficulty === d);
    if (group.length === 0) continue;
    byDifficulty.push({
      difficulty: d,
      taskCount: group.length,
      strictPassRate: avg(group.map((e) => (e.strictPass ? 100 : 0))),
      meanComposite: avg(group.map((e) => e.compositeScore)),
    });
  }

  // Group by instance_id to compute unbiased pass@k across multi-sample runs
  const byTask = new Map<string, EvaluationRecord[]>();
  for (const e of evaluations) {
    const list = byTask.get(e.instance_id) ?? [];
    list.push(e);
    byTask.set(e.instance_id, list);
  }
  const minSamplesPerTask =
    byTask.size > 0 ? Math.min(...Array.from(byTask.values()).map((g) => g.length)) : 0;
  let passAtK: Record<string, number> | undefined;
  if (minSamplesPerTask >= 1) {
    const candidateKs = [1, 3, 5, 10].filter((k) => k <= minSamplesPerTask);
    if (candidateKs.length > 0) {
      passAtK = {};
      for (const k of candidateKs) {
        const taskEstimates = Array.from(byTask.values()).map((g) => {
          const c = g.filter((r) => r.strictPass).length;
          return estimatePassAtK(g.length, c, k) * 100;
        });
        passAtK[`pass@${k}`] = avg(taskEstimates);
      }
    }
  }

  let efficiency: EfficiencySummary | undefined;
  if (predictions && predictions.length > 0) {
    const totalPromptTokens = predictions.reduce((s, p) => s + p.prompt_tokens, 0);
    const totalCompletionTokens = predictions.reduce((s, p) => s + p.completion_tokens, 0);
    const passAt1Count = predictions.filter((p) =>
      p.attempts && p.attempts.length > 0 ? p.attempts[0]!.strictPass : false,
    ).length;
    const cost = estimateTokenCostUsd(
      predictions[0]!.model,
      totalPromptTokens,
      totalCompletionTokens,
    );
    efficiency = {
      totalPromptTokens,
      totalCompletionTokens,
      meanTurns: avg(predictions.map((p) => p.turns_used)),
      meanInspectCalls: avg(predictions.map((p) => p.inspect_calls)),
      meanUndoCalls: avg(predictions.map((p) => p.undo_calls)),
      medianLatencyMs: median(predictions.map((p) => p.latency_ms)),
      passAt1Rate: Math.round((passAt1Count / predictions.length) * 1000) / 10,
      ...(cost !== undefined ? { estimatedCostUsd: cost } : {}),
    };
  }

  return {
    wilson95CI,
    byDifficulty,
    ...(passAtK ? { passAtK } : {}),
    ...(efficiency ? { efficiency } : {}),
  };
}

/**
 * Exact two-sided binomial McNemar test p-value for paired binary pass/fail outcomes.
 * `b` = Run A fail & Run B pass (gained); `c` = Run A pass & Run B fail (regressed).
 */
export function mcnemarExactPValue(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let sum = 0;
  let binom = 1;
  for (let i = 0; i <= k; i++) {
    if (i > 0) binom = (binom * (n - i + 1)) / i;
    sum += binom;
  }
  const p = Math.min(1, 2 * sum * Math.pow(0.5, n));
  return Math.round(p * 10000) / 10000;
}

export type RunComparisonResult = {
  readonly labelA: string;
  readonly labelB: string;
  readonly sharedTasks: number;
  readonly bothPass: readonly string[];
  readonly bothFail: readonly string[];
  readonly gained: readonly string[];
  readonly regressed: readonly string[];
  readonly deltaStrictPassPct: number;
  readonly deltaMeanComposite: number;
  readonly mcnemarPValue: number;
};

/**
 * Paired A/B benchmark run comparison (like SWE-bench & OSWorld ablation diffs).
 */
export function compareRuns(
  labelA: string,
  recordsA: readonly EvaluationRecord[],
  labelB: string,
  recordsB: readonly EvaluationRecord[],
): RunComparisonResult {
  const hasMultiSample =
    recordsA.some((r) => (r.sample_id ?? 0) > 0) || recordsB.some((r) => (r.sample_id ?? 0) > 0);
  const keyOf = (r: EvaluationRecord) =>
    hasMultiSample ? `${r.instance_id}#${r.sample_id ?? 0}` : r.instance_id;
  const mapA = new Map(recordsA.map((r) => [keyOf(r), r]));
  const mapB = new Map(recordsB.map((r) => [keyOf(r), r]));
  const sharedIds = Array.from(mapA.keys())
    .filter((id) => mapB.has(id))
    .sort();

  const bothPass: string[] = [];
  const bothFail: string[] = [];
  const gained: string[] = [];
  const regressed: string[] = [];
  let sumDeltaComp = 0;

  for (const id of sharedIds) {
    const a = mapA.get(id)!;
    const b = mapB.get(id)!;
    sumDeltaComp += b.compositeScore - a.compositeScore;
    if (a.strictPass && b.strictPass) bothPass.push(id);
    else if (!a.strictPass && !b.strictPass) bothFail.push(id);
    else if (!a.strictPass && b.strictPass) gained.push(id);
    else regressed.push(id);
  }

  const n = sharedIds.length;
  const passA = n > 0 ? ((bothPass.length + regressed.length) / n) * 100 : 0;
  const passB = n > 0 ? ((bothPass.length + gained.length) / n) * 100 : 0;

  return {
    labelA,
    labelB,
    sharedTasks: n,
    bothPass,
    bothFail,
    gained,
    regressed,
    deltaStrictPassPct: Math.round((passB - passA) * 10) / 10,
    deltaMeanComposite: n > 0 ? Math.round((sumDeltaComp / n) * 10) / 10 : 0,
    mcnemarPValue: mcnemarExactPValue(gained.length, regressed.length),
  };
}

export function formatComparisonMarkdown(cmp: RunComparisonResult): string {
  const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`);
  const lines = [
    `# ChiselBench Paired Run Comparison`,
    `- **Baseline (A)**: \`${cmp.labelA}\``,
    `- **Candidate (B)**: \`${cmp.labelB}\``,
    `- **Shared Tasks**: ${cmp.sharedTasks} | **Δ Strict Pass**: ${sign(cmp.deltaStrictPassPct)}% | **Δ Composite**: ${sign(cmp.deltaMeanComposite)} | **McNemar exact p**: ${cmp.mcnemarPValue}`,
    "",
    `| Outcome | Count | Instance IDs |`,
    `| --- | ---: | --- |`,
    `| **Gained (FAIL → PASS)** | ${cmp.gained.length} | ${cmp.gained.join(", ") || "—"} |`,
    `| **Regressed (PASS → FAIL)** | ${cmp.regressed.length} | ${cmp.regressed.join(", ") || "—"} |`,
    `| Both PASS | ${cmp.bothPass.length} | ${cmp.bothPass.join(", ") || "—"} |`,
    `| Both FAIL | ${cmp.bothFail.length} | ${cmp.bothFail.join(", ") || "—"} |`,
  ];
  return lines.join("\n");
}

export type LeaderboardEntry = {
  readonly runId: string;
  readonly summary: BenchmarkRunSummary;
  readonly stats?: ExtendedRunStats;
  readonly vlmGatedAesthetic?: number;
};

export function formatLeaderboardMarkdown(entries: readonly LeaderboardEntry[]): string {
  const sorted = [...entries].sort((a, b) => {
    if (b.summary.overall.strictPassRate !== a.summary.overall.strictPassRate) {
      return b.summary.overall.strictPassRate - a.summary.overall.strictPassRate;
    }
    return b.summary.overall.meanComposite - a.summary.overall.meanComposite;
  });

  const hasVlm = sorted.some((e) => e.vlmGatedAesthetic !== undefined);
  const lines: string[] = [
    "# ChiselBench Leaderboard",
    "",
    hasVlm
      ? "| Rank | Run / Model | Regime | Tasks | Strict Pass (%) | 95% Wilson CI | ESR (%) | TSI | FCS | ELP | AGS | VLM | Composite |"
      : "| Rank | Run / Model | Regime | Tasks | Strict Pass (%) | 95% Wilson CI | ESR (%) | TSI | FCS | ELP | AGS | Composite |",
    hasVlm
      ? "| ---: | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
      : "| ---: | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  sorted.forEach((entry, idx) => {
    const o = entry.summary.overall;
    const ci = entry.stats
      ? `[${entry.stats.wilson95CI[0]}, ${entry.stats.wilson95CI[1]}]`
      : "—";
    const vlmCol = hasVlm ? ` ${entry.vlmGatedAesthetic ?? "—"} |` : "";
    lines.push(
      `| ${idx + 1} | \`${entry.summary.label}\` | \`${entry.summary.regime}\` | ${entry.summary.taskCount} | **${o.strictPassRate}** | ${ci} | ${o.esrRate} | ${o.meanTsi} | ${o.meanFcs} | ${o.meanElp ?? "—"} | ${o.meanAgs ?? "—"} |${vlmCol} **${o.meanComposite}** |`,
    );
  });

  return lines.join("\n");
}
