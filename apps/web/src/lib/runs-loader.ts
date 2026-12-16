import fs from "node:fs";
import path from "node:path";
import { getBenchPaths } from "./bench-paths";
import type {
  BenchmarkRunSummary,
  CompareResult,
  DatasetOverview,
  EvaluationRecord,
  ExtendedRunStats,
  RunDetail,
  RunListItem,
  RunManifest,
} from "./types";

function readJsonSafe<T>(filePath: string): T | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return undefined;
  }
}

function readJsonlSafe<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const out: T[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t) as T);
    } catch {
      // skip malformed line in web preview
    }
  }
  return out;
}

export function loadDatasetOverview(): DatasetOverview {
  const { datasetDir } = getBenchPaths();
  const manifest = readJsonSafe<{
    version?: string;
    tasks?: Array<{
      id: string;
      track: string;
      split: string;
      difficulty: string;
      files?: readonly string[];
    }>;
  }>(path.join(datasetDir, "manifest.json"));

  const tasks = manifest?.tasks ?? [];
  const splits: Record<string, number> = {};
  const tracks: Record<string, number> = {};
  const difficulties: Record<string, number> = {};
  let schemTasks = 0;

  for (const t of tasks) {
    splits[t.split] = (splits[t.split] ?? 0) + 1;
    tracks[t.track] = (tracks[t.track] ?? 0) + 1;
    difficulties[t.difficulty] = (difficulties[t.difficulty] ?? 0) + 1;
    if (t.files?.some((f) => f.endsWith(".schem") || f.endsWith(".litematic"))) {
      schemTasks++;
    }
  }

  return {
    version: manifest?.version ?? "1.0.0",
    totalTasks: tasks.length,
    splits,
    tracks,
    difficulties,
    schemTasks,
  };
}

export function listRuns(): RunListItem[] {
  const { runsDir } = getBenchPaths();
  if (!fs.existsSync(runsDir)) return [];

  const items: RunListItem[] = [];
  for (const dirent of fs.readdirSync(runsDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const dir = path.join(runsDir, dirent.name);
    const summary = readJsonSafe<BenchmarkRunSummary>(path.join(dir, "summary.json"));
    if (!summary) continue;

    const stats = readJsonSafe<ExtendedRunStats>(path.join(dir, "stats.json"));
    const manifest = readJsonSafe<RunManifest>(path.join(dir, "manifest.json"));
    const vlm = readJsonSafe<{ meanGatedAesthetic?: number }>(path.join(dir, "vlm_judge.json"));
    const hasArtifacts = fs.existsSync(path.join(dir, "artifacts"));
    const hasTrajectories = fs.existsSync(path.join(dir, "trajectories"));
    const isBaseline =
      dirent.name.startsWith("baseline_") ||
      summary.label.includes("reference-gold") ||
      summary.label.includes("naive-box");

    items.push({
      runId: dirent.name,
      summary,
      ...(stats ? { stats } : {}),
      ...(manifest ? { manifest } : {}),
      ...(vlm?.meanGatedAesthetic !== undefined
        ? { vlmGatedAesthetic: vlm.meanGatedAesthetic }
        : {}),
      hasArtifacts,
      hasTrajectories,
      estimatedCostUsd: stats?.estimatedCostUsd ?? 0,
      isBaseline,
    });
  }

  return items.sort((a, b) => {
    if (b.summary.overall.strictPassRate !== a.summary.overall.strictPassRate) {
      return b.summary.overall.strictPassRate - a.summary.overall.strictPassRate;
    }
    return b.summary.overall.meanComposite - a.summary.overall.meanComposite;
  });
}

export function loadRunDetail(runId: string): RunDetail | null {
  const safeId = path.basename(runId);
  const runs = listRuns();
  const run = runs.find((r) => r.runId === safeId);
  if (!run) return null;

  const { runsDir } = getBenchPaths();
  const dir = path.join(runsDir, safeId);
  const rawEvals = readJsonlSafe<EvaluationRecord>(path.join(dir, "evaluations.jsonl"));

  const evaluations = rawEvals.map((ev) => {
    const artKey =
      ev.sample_id && ev.sample_id > 0 ? `${ev.instance_id}__s${ev.sample_id}` : ev.instance_id;
    const artDir = path.join(dir, "artifacts", artKey);
    return {
      ...ev,
      artifacts: {
        svg: fs.existsSync(path.join(artDir, "blueprint.svg")),
        png: fs.existsSync(path.join(artDir, "preview.png")),
        slice: fs.existsSync(path.join(artDir, "slice_y1.txt")),
        schem: fs.existsSync(path.join(artDir, "final.schem")),
      },
    };
  });

  return { run, evaluations };
}

function mcnemarExactPValue(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let coeff = 1;
  const pow = Math.pow(0.5, n);
  for (let i = 0; i <= k; i++) {
    if (i > 0) coeff = (coeff * (n - i + 1)) / i;
    tail += coeff * pow;
  }
  return Math.min(1, Math.round(2 * tail * 10000) / 10000);
}

export function compareTwoRuns(runIdA: string, runIdB: string): CompareResult | null {
  const detailA = loadRunDetail(runIdA);
  const detailB = loadRunDetail(runIdB);
  if (!detailA || !detailB) return null;

  const keyOf = (r: EvaluationRecord) => `${r.instance_id}#${r.sample_id ?? 0}`;
  const mapA = new Map(detailA.evaluations.map((r) => [keyOf(r), r]));
  const mapB = new Map(detailB.evaluations.map((r) => [keyOf(r), r]));

  const gained: string[] = [];
  const regressed: string[] = [];
  const bothPass: string[] = [];
  const bothFail: string[] = [];
  let sumCompA = 0;
  let sumCompB = 0;
  let shared = 0;

  for (const [key, a] of mapA) {
    const b = mapB.get(key);
    if (!b) continue;
    shared++;
    sumCompA += a.compositeScore;
    sumCompB += b.compositeScore;
    const label = a.sample_id ? key : a.instance_id;
    if (!a.strictPass && b.strictPass) gained.push(label);
    else if (a.strictPass && !b.strictPass) regressed.push(label);
    else if (a.strictPass && b.strictPass) bothPass.push(label);
    else bothFail.push(label);
  }

  const passRateA =
    shared === 0 ? 0 : Math.round(((bothPass.length + regressed.length) / shared) * 1000) / 10;
  const passRateB =
    shared === 0 ? 0 : Math.round(((bothPass.length + gained.length) / shared) * 1000) / 10;
  const meanCompositeA = shared === 0 ? 0 : Math.round((sumCompA / shared) * 10) / 10;
  const meanCompositeB = shared === 0 ? 0 : Math.round((sumCompB / shared) * 10) / 10;

  return {
    runA: detailA.run.runId,
    runB: detailB.run.runId,
    sharedTasks: shared,
    passRateA,
    passRateB,
    deltaPassRate: Math.round((passRateB - passRateA) * 10) / 10,
    meanCompositeA,
    meanCompositeB,
    deltaComposite: Math.round((meanCompositeB - meanCompositeA) * 10) / 10,
    gained,
    regressed,
    bothPass,
    bothFail,
    mcnemarPValue: mcnemarExactPValue(regressed.length, gained.length),
  };
}
