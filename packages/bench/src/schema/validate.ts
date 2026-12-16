import type {
  BenchmarkTrack,
  DatasetSplit,
  PredictionRecord,
  TaskConstraints,
  TaskDifficulty,
  TaskManifestFile,
} from "./types.ts";

const VALID_TRACKS = new Set<BenchmarkTrack>([
  "arch_gen",
  "spatial_repair",
  "modular_edit",
  "organic_sculpt",
]);
const VALID_DIFFICULTIES = new Set<TaskDifficulty>(["easy", "medium", "hard"]);
const VALID_SPLITS = new Set<DatasetSplit>(["dev", "test"]);
const VALID_ROTATIONS = new Set<number>([0, 90, 180, 270]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isTuple3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function assertNonNegInt(
  obj: Record<string, unknown>,
  key: string,
  prefix: string,
  errors: string[],
): void {
  const val = obj[key];
  if (val === undefined) return;
  if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
    errors.push(`${prefix}.${key}: expected non-negative integer, got ${JSON.stringify(val)}`);
  }
}

function assertUnitRatio(
  obj: Record<string, unknown>,
  key: string,
  prefix: string,
  errors: string[],
): void {
  const val = obj[key];
  if (val === undefined) return;
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1) {
    errors.push(`${prefix}.${key}: expected number in [0, 1], got ${JSON.stringify(val)}`);
  }
}

function assertStringArray(
  obj: Record<string, unknown>,
  key: string,
  prefix: string,
  errors: string[],
): void {
  const val = obj[key];
  if (val === undefined) return;
  if (!Array.isArray(val) || !val.every((s) => typeof s === "string" && s.trim().length > 0)) {
    errors.push(`${prefix}.${key}: expected non-empty string[]`);
  }
}

export function validateConstraintsSchema(
  raw: unknown,
  prefix = "constraints",
): readonly string[] {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return [`${prefix}: expected object`];
  }
  assertNonNegInt(raw, "minVoxels", prefix, errors);
  assertNonNegInt(raw, "maxVoxels", prefix, errors);
  assertNonNegInt(raw, "minUniqueMaterials", prefix, errors);
  assertNonNegInt(raw, "minDoors", prefix, errors);
  assertNonNegInt(raw, "minGlassBlocks", prefix, errors);
  assertNonNegInt(raw, "minLightBlocks", prefix, errors);
  assertNonNegInt(raw, "minStairBlocks", prefix, errors);
  assertNonNegInt(raw, "minWalkableCells", prefix, errors);
  assertUnitRatio(raw, "minInteriorLightCoverage", prefix, errors);
  assertUnitRatio(raw, "minPreservationRecall", prefix, errors);
  if (raw.minAgsScore !== undefined) {
    if (
      typeof raw.minAgsScore !== "number" ||
      !Number.isFinite(raw.minAgsScore) ||
      raw.minAgsScore < 0 ||
      raw.minAgsScore > 100
    ) {
      errors.push(`${prefix}.minAgsScore: expected number in [0, 100], got ${JSON.stringify(raw.minAgsScore)}`);
    }
  }
  assertStringArray(raw, "requiredElements", prefix, errors);
  assertStringArray(raw, "requiredBlockPatterns", prefix, errors);
  assertStringArray(raw, "allowFloatingElements", prefix, errors);
  assertStringArray(raw, "protectedElementPrefixes", prefix, errors);

  if (raw.minSpan !== undefined) {
    if (!isTuple3(raw.minSpan) || raw.minSpan.some((n) => n < 1)) {
      errors.push(`${prefix}.minSpan: expected [x>=1, y>=1, z>=1]`);
    }
  }
  if (
    typeof raw.minVoxels === "number" &&
    typeof raw.maxVoxels === "number" &&
    raw.minVoxels > raw.maxVoxels
  ) {
    errors.push(`${prefix}: minVoxels (${raw.minVoxels}) > maxVoxels (${raw.maxVoxels})`);
  }
  return errors;
}

export function validateTaskManifestSchema(
  raw: unknown,
  sourceLabel = "task.json",
): { readonly valid: boolean; readonly errors: readonly string[]; readonly data?: TaskManifestFile } {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { valid: false, errors: [`${sourceLabel}: root must be a JSON object`] };
  }

  if (typeof raw.id !== "string" || !/^[a-z0-9][a-z0-9_-]{2,64}$/.test(raw.id)) {
    errors.push(`${sourceLabel}.id: must match /^[a-z0-9][a-z0-9_-]{2,64}$/`);
  }
  if (typeof raw.title !== "string" || raw.title.trim().length < 3) {
    errors.push(`${sourceLabel}.title: must be a non-empty string`);
  }
  if (typeof raw.track !== "string" || !VALID_TRACKS.has(raw.track as BenchmarkTrack)) {
    errors.push(`${sourceLabel}.track: invalid track "${String(raw.track)}"`);
  }
  if (
    typeof raw.difficulty !== "string" ||
    !VALID_DIFFICULTIES.has(raw.difficulty as TaskDifficulty)
  ) {
    errors.push(`${sourceLabel}.difficulty: invalid difficulty "${String(raw.difficulty)}"`);
  }
  if (typeof raw.split !== "string" || !VALID_SPLITS.has(raw.split as DatasetSplit)) {
    errors.push(`${sourceLabel}.split: must be "dev" or "test"`);
  }
  if (typeof raw.prompt !== "string" || raw.prompt.trim().length < 15) {
    errors.push(`${sourceLabel}.prompt: must be a descriptive prompt (>= 15 chars)`);
  }

  // Validate initial modules if present
  if (raw.initModules !== undefined) {
    if (!Array.isArray(raw.initModules)) {
      errors.push(`${sourceLabel}.initModules: expected array`);
    } else {
      for (let i = 0; i < raw.initModules.length; i++) {
        const m = raw.initModules[i];
        if (!isRecord(m) || typeof m.id !== "string" || typeof m.scriptFile !== "string") {
          errors.push(`${sourceLabel}.initModules[${i}]: requires string id and scriptFile`);
        } else {
          if (m.offset !== undefined && !isTuple3(m.offset)) {
            errors.push(`${sourceLabel}.initModules[${i}].offset: expected [x, y, z]`);
          }
          if (m.rotationY !== undefined && !VALID_ROTATIONS.has(Number(m.rotationY))) {
            errors.push(`${sourceLabel}.initModules[${i}].rotationY: expected 0|90|180|270`);
          }
        }
      }
    }
  }

  errors.push(...validateConstraintsSchema(raw.constraints, `${sourceLabel}.constraints`));

  if (!isRecord(raw.reference)) {
    errors.push(`${sourceLabel}.reference: required object`);
  } else {
    if (raw.reference.mode !== "replace" && raw.reference.mode !== "patch") {
      errors.push(`${sourceLabel}.reference.mode: must be "replace" or "patch"`);
    }
    const hasScript = typeof raw.reference.scriptFile === "string";
    const hasMods = Array.isArray(raw.reference.modules) && raw.reference.modules.length > 0;
    if (!hasScript && !hasMods) {
      errors.push(`${sourceLabel}.reference: must provide scriptFile or non-empty modules`);
    }
  }

  return errors.length === 0
    ? { valid: true, errors: [], data: raw as unknown as TaskManifestFile }
    : { valid: false, errors };
}

export function validatePredictionRecord(
  raw: unknown,
  rowIndex: number,
): { readonly valid: boolean; readonly errors: readonly string[]; readonly data?: PredictionRecord } {
  const errors: string[] = [];
  const p = `predictions.jsonl:${rowIndex + 1}`;
  if (!isRecord(raw)) return { valid: false, errors: [`${p}: expected JSON object`] };
  if (typeof raw.instance_id !== "string" || !raw.instance_id.trim()) {
    errors.push(`${p}.instance_id: required string`);
  }
  if (typeof raw.model !== "string" || !raw.model.trim()) {
    errors.push(`${p}.model: required string`);
  }
  if (!isRecord(raw.submission)) {
    errors.push(`${p}.submission: required object`);
  }
  return errors.length === 0
    ? { valid: true, errors: [], data: raw as unknown as PredictionRecord }
    : { valid: false, errors };
}

export function isValidConstraints(c: TaskConstraints): boolean {
  return validateConstraintsSchema(c).length === 0;
}

export type PredictionsAuditResult = {
  readonly passed: boolean;
  readonly rowCount: number;
  readonly uniqueInstances: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
};

/**
 * Pre-flight submission audit for third-party `predictions.jsonl` files (SWE-bench submission validator):
 * checks schema, duplicate `(instance_id, sample_id)` pairs, unknown/missing tasks, and `task_hash` drift.
 */
export function auditPredictionsRows(
  rawRows: readonly unknown[],
  expectedTasks: readonly { readonly id: string; readonly contentHash: string }[],
): PredictionsAuditResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const expectedById = new Map(expectedTasks.map((t) => [t.id, t]));
  const seenKeys = new Set<string>();
  const coveredIds = new Set<string>();

  for (let i = 0; i < rawRows.length; i++) {
    const check = validatePredictionRecord(rawRows[i], i);
    if (!check.valid || !check.data) {
      errors.push(...check.errors);
      continue;
    }
    const row = check.data;
    const key = `${row.instance_id}#${row.sample_id ?? 0}`;
    if (seenKeys.has(key)) {
      errors.push(`predictions.jsonl:${i + 1}: duplicate (instance_id, sample_id) "${key}".`);
    }
    seenKeys.add(key);
    coveredIds.add(row.instance_id);

    const expected = expectedById.get(row.instance_id);
    if (!expected) {
      warnings.push(
        `predictions.jsonl:${i + 1}: unknown instance_id "${row.instance_id}" not in target split.`,
      );
    } else if (row.task_hash && row.task_hash !== expected.contentHash) {
      errors.push(
        `predictions.jsonl:${i + 1}: task_hash mismatch for "${row.instance_id}" (prediction=${row.task_hash}, dataset=${expected.contentHash}).`,
      );
    }
  }

  for (const t of expectedTasks) {
    if (!coveredIds.has(t.id)) {
      errors.push(`Missing prediction for required task "${t.id}".`);
    }
  }

  return {
    passed: errors.length === 0,
    rowCount: rawRows.length,
    uniqueInstances: coveredIds.size,
    errors,
    warnings,
  };
}

