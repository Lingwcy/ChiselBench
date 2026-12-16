import fs from "node:fs";
import path from "node:path";
import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { encodeSpongeSchem } from "../engine/voxel/io/schem.ts";
import { renderVoxelSlice2D } from "../engine/voxel/linter.ts";
import { renderArchitecturalBlueprintSvg } from "./render-ortho.ts";
import { renderMultiViewPng } from "./render-png.ts";
import type {
  BenchmarkRunSummary,
  EvaluationRecord,
  PredictionRecord,
} from "../schema/types.ts";

export function readJsonl<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const rows: T[] = [];
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as T);
    } catch (err) {
      throw new Error(
        `Invalid JSONL at ${filePath}:${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return rows;
}

export function appendJsonl<T>(filePath: string, record: T): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
}

export function writeJsonl<T>(filePath: string, records: readonly T[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = records.map((r) => JSON.stringify(r)).join("\n");
  fs.writeFileSync(filePath, content ? `${content}\n` : "", "utf8");
}

export function writeRunManifest(
  runDir: string,
  manifest: Record<string, unknown>,
): void {
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(
    path.join(runDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

export function writeRunSummary(
  runDir: string,
  summary: BenchmarkRunSummary,
  markdown: string,
): void {
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(
    path.join(runDir, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(path.join(runDir, "report.md"), `${markdown}\n`, "utf8");
}

export function writeEvaluationArtifacts(
  runDir: string,
  instanceId: string,
  entries: readonly VoxelSceneEntry[],
): void {
  const nonAir = entries.filter((e) => e.type !== "minecraft:air");
  if (nonAir.length === 0) return;
  const artDir = path.join(runDir, "artifacts", instanceId);
  fs.mkdirSync(artDir, { recursive: true });
  const schem = encodeSpongeSchem(nonAir, { name: instanceId });
  fs.writeFileSync(path.join(artDir, "final.schem"), schem);
  let minY = Infinity;
  for (const e of nonAir) {
    if (e.y < minY) minY = e.y;
  }
  const slice = renderVoxelSlice2D(nonAir, { axis: "y", coord: minY + 1, maxGridSize: 48 });
  fs.writeFileSync(path.join(artDir, "slice_y1.txt"), `${slice.grid}\n`, "utf8");
  const svg = renderArchitecturalBlueprintSvg(nonAir, instanceId);
  fs.writeFileSync(path.join(artDir, "blueprint.svg"), svg, "utf8");
  const png = renderMultiViewPng(nonAir);
  fs.writeFileSync(path.join(artDir, "preview.png"), png);
}

/**
 * Loads existing predictions keyed by `instance_id` for `--resume` support.
 */
export function loadCompletedPredictions(
  predictionsPath: string,
): Map<string, PredictionRecord> {
  const map = new Map<string, PredictionRecord>();
  for (const row of readJsonl<PredictionRecord>(predictionsPath)) {
    if (row.status === "completed") {
      map.set(row.instance_id, row);
    }
  }
  return map;
}

export function stripEntriesForStorage(record: EvaluationRecord): Omit<EvaluationRecord, "finalEntries"> {
  const { finalEntries: _ignored, ...rest } = record;
  return rest;
}
