import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  BenchmarkTrack,
  ChiselBenchTask,
  DatasetManifest,
  DatasetSplit,
  ModuleScriptInput,
  TaskManifestFile,
} from "../schema/types.ts";

export const DEFAULT_DATASET_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "../../dataset",
);

function sha256Text(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

function readRequiredFile(taskDir: string, relPath: string): string {
  const full = path.resolve(taskDir, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing task asset "${relPath}" in ${taskDir}`);
  }
  return fs.readFileSync(full, "utf8");
}

import { validateTaskManifestSchema } from "../schema/validate.ts";

function loadTaskFromDir(taskDir: string): ChiselBenchTask {
  const manifestPath = path.join(taskDir, "task.json");
  const rawManifest = fs.readFileSync(manifestPath, "utf8");
  const parsed = JSON.parse(rawManifest) as unknown;
  const schemaCheck = validateTaskManifestSchema(parsed, manifestPath);
  if (!schemaCheck.valid || !schemaCheck.data) {
    throw new Error(`Invalid task schema:\n  - ${schemaCheck.errors.join("\n  - ")}`);
  }
  const spec: TaskManifestFile = schemaCheck.data;

  const hashInputs: string[] = [rawManifest];

  let initialSceneScript: string | undefined;
  if (spec.initScriptFile) {
    initialSceneScript = readRequiredFile(taskDir, spec.initScriptFile);
    hashInputs.push(initialSceneScript);
  }

  let initialBlueprintPath: string | undefined;
  if (spec.initBlueprintFile) {
    initialBlueprintPath = path.resolve(taskDir, spec.initBlueprintFile);
    if (!fs.existsSync(initialBlueprintPath)) {
      throw new Error(`Missing initial blueprint "${spec.initBlueprintFile}" in ${taskDir}`);
    }
    hashInputs.push(
      crypto.createHash("sha256").update(fs.readFileSync(initialBlueprintPath)).digest("hex"),
    );
  }

  let initialModules: ModuleScriptInput[] | undefined;
  if (spec.initModules && spec.initModules.length > 0) {
    initialModules = spec.initModules.map((m) => {
      const script = readRequiredFile(taskDir, m.scriptFile);
      hashInputs.push(script);
      return {
        id: m.id,
        ...(m.offset ? { offset: m.offset } : {}),
        ...(m.rotationY !== undefined ? { rotationY: m.rotationY } : {}),
        script,
      };
    });
  }

  let refScript: string | undefined;
  let refModules: ModuleScriptInput[] | undefined;
  if (spec.reference.scriptFile) {
    refScript = readRequiredFile(taskDir, spec.reference.scriptFile);
  }
  if (spec.reference.modules && spec.reference.modules.length > 0) {
    refModules = spec.reference.modules.map((m) => ({
      id: m.id,
      ...(m.offset ? { offset: m.offset } : {}),
      ...(m.rotationY !== undefined ? { rotationY: m.rotationY } : {}),
      script: readRequiredFile(taskDir, m.scriptFile),
    }));
  }

  const contentHash = sha256Text(hashInputs.join("\n---\n"));

  return {
    id: spec.id,
    title: spec.title,
    track: spec.track,
    difficulty: spec.difficulty,
    split: spec.split,
    contentHash,
    prompt: spec.prompt,
    ...(initialSceneScript !== undefined ? { initialSceneScript } : {}),
    ...(initialBlueprintPath !== undefined ? { initialBlueprintPath } : {}),
    ...(initialModules ? { initialModules } : {}),
    ...(spec.expectedInitialDefects ? { expectedInitialDefects: spec.expectedInitialDefects } : {}),
    constraints: spec.constraints,
    referenceSubmission: {
      taskId: spec.id,
      modelId: "reference-gold",
      mode: spec.reference.mode,
      ...(refScript !== undefined ? { script: refScript } : {}),
      ...(refModules ? { modules: refModules } : {}),
    },
  };
}

export type LoadDatasetOptions = {
  readonly datasetDir?: string;
  readonly split?: DatasetSplit;
  readonly track?: BenchmarkTrack;
  readonly ids?: ReadonlySet<string>;
};

export function loadDatasetTasks(options: LoadDatasetOptions = {}): ChiselBenchTask[] {
  const datasetDir = options.datasetDir ?? DEFAULT_DATASET_DIR;
  const tasksRoot = path.join(datasetDir, "tasks");
  if (!fs.existsSync(tasksRoot)) {
    throw new Error(`Dataset tasks directory not found: ${tasksRoot}`);
  }

  const loaded: ChiselBenchTask[] = [];
  const trackDirs = fs
    .readdirSync(tasksRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const trackName of trackDirs) {
    const trackPath = path.join(tasksRoot, trackName);
    const taskDirs = fs
      .readdirSync(trackPath, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const dirName of taskDirs) {
      const taskDir = path.join(trackPath, dirName);
      if (!fs.existsSync(path.join(taskDir, "task.json"))) continue;
      const task = loadTaskFromDir(taskDir);
      if (options.split && task.split !== options.split) continue;
      if (options.track && task.track !== options.track) continue;
      if (options.ids && !options.ids.has(task.id)) continue;
      loaded.push(task);
    }
  }

  return loaded;
}

export function buildDatasetManifest(
  datasetDir: string = DEFAULT_DATASET_DIR,
  version = "1.0.0",
): DatasetManifest {
  const tasks = loadDatasetTasks({ datasetDir });
  return {
    benchmarkName: "ChiselBench",
    version,
    generatedAt: new Date().toISOString(),
    tasks: tasks.map((t) => ({
      id: t.id,
      track: t.track,
      split: t.split,
      path: `tasks/${t.track}/${t.id}`,
      contentHash: t.contentHash,
    })),
  };
}

export type ManifestVerificationResult = {
  readonly passed: boolean;
  readonly checkedTasks: number;
  readonly errors: readonly string[];
};

/**
 * Verifies every on-disk task's SHA-256 content hash against `dataset/manifest.json`
 * to prevent silent benchmark drift or dataset tampering (SWE-bench integrity pattern).
 */
export function verifyDatasetManifest(
  datasetDir: string = DEFAULT_DATASET_DIR,
): ManifestVerificationResult {
  const manifestPath = path.join(datasetDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return {
      passed: false,
      checkedTasks: 0,
      errors: [`Missing manifest.json at ${manifestPath}. Run \`cli.ts validate --write-manifest\`.`],
    };
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as DatasetManifest;
  const tasks = loadDatasetTasks({ datasetDir });
  const actualById = new Map(tasks.map((t) => [t.id, t]));
  const pinnedById = new Map(manifest.tasks.map((t) => [t.id, t]));
  const errors: string[] = [];

  for (const pinned of manifest.tasks) {
    const actual = actualById.get(pinned.id);
    if (!actual) {
      errors.push(`Pinned task "${pinned.id}" is missing on disk.`);
      continue;
    }
    if (actual.contentHash !== pinned.contentHash) {
      errors.push(
        `Task "${pinned.id}" hash drift: manifest=${pinned.contentHash}, disk=${actual.contentHash}.`,
      );
    }
    if (actual.split !== pinned.split || actual.track !== pinned.track) {
      errors.push(
        `Task "${pinned.id}" metadata drift: manifest=(${pinned.track}/${pinned.split}), disk=(${actual.track}/${actual.split}).`,
      );
    }
  }

  for (const actual of tasks) {
    if (!pinnedById.has(actual.id)) {
      errors.push(`Unpinned task "${actual.id}" found on disk (not listed in manifest.json).`);
    }
  }

  return { passed: errors.length === 0, checkedTasks: tasks.length, errors };
}

/**
 * Exports all tasks to a flat HuggingFace-compatible `instances.jsonl` file
 * (including base64-encoded `.schem` bytes when present) for cross-language harnesses.
 */
export function exportDatasetJsonl(
  datasetDir: string = DEFAULT_DATASET_DIR,
  outputPath: string = path.join(datasetDir, "instances.jsonl"),
): { readonly count: number; readonly outputPath: string } {
  const tasks = loadDatasetTasks({ datasetDir });
  const lines = tasks.map((t) =>
    JSON.stringify({
      instance_id: t.id,
      title: t.title,
      track: t.track,
      difficulty: t.difficulty,
      split: t.split,
      content_hash: t.contentHash,
      prompt: t.prompt,
      initial_scene_script: t.initialSceneScript ?? null,
      initial_blueprint_base64: t.initialBlueprintPath
        ? fs.readFileSync(t.initialBlueprintPath).toString("base64")
        : null,
      initial_modules: t.initialModules ?? null,
      constraints: t.constraints,
    }),
  );
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
  return { count: tasks.length, outputPath };
}

