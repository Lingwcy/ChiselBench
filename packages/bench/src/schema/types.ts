import type {
  BoundingBox,
  VoxelModuleRotation,
  VoxelSceneEntry,
} from "../engine/shared/voxel.ts";
import type { VoxelLintReport } from "../engine/voxel/linter.ts";
import type { GeometricRichnessReport } from "../evaluators/geometric-richness.ts";
import type { SpatialSimilarityReport } from "../evaluators/spatial-similarity.ts";

export type BenchmarkTrack =
  | "arch_gen"
  | "spatial_repair"
  | "modular_edit"
  | "organic_sculpt";

export type TaskDifficulty = "easy" | "medium" | "hard";
export type DatasetSplit = "dev" | "test";
export type ToolRegime = "full_dsl" | "primitive_only";
export type FeedbackRegime = "single_shot" | "lint_only" | "lint_slice2d";

export type ModuleScriptInput = {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly script: string;
  readonly offset?: readonly [number, number, number];
  readonly rotationY?: VoxelModuleRotation;
};

/**
 * On-disk JSON manifest inside `dataset/tasks/<track>/<id>/task.json`.
 * Keeps task metadata strictly separated from executable scripts/blueprints.
 */
export type TaskManifestFile = {
  readonly id: string;
  readonly title: string;
  readonly track: BenchmarkTrack;
  readonly difficulty: TaskDifficulty;
  readonly split: DatasetSplit;
  readonly prompt: string;
  /** Relative path to initial script (for `spatial_repair`). */
  readonly initScriptFile?: string;
  /** Relative path to initial `.schem` / `.litematic` blueprint (optional). */
  readonly initBlueprintFile?: string;
  /** Initial modules metadata pointing to relative script files (for `modular_edit`). */
  readonly initModules?: ReadonlyArray<{
    readonly id: string;
    readonly offset?: readonly [number, number, number];
    readonly rotationY?: VoxelModuleRotation;
    readonly scriptFile: string;
  }>;
  readonly expectedInitialDefects?: ExpectedInitialDefects;
  readonly constraints: TaskConstraints;
  readonly reference: {
    readonly mode: "replace" | "patch";
    readonly scriptFile?: string;
    readonly modules?: ReadonlyArray<{
      readonly id: string;
      readonly offset?: readonly [number, number, number];
      readonly rotationY?: VoxelModuleRotation;
      readonly scriptFile: string;
    }>;
  };
};

export type ExpectedInitialDefects = {
  readonly expectFloating?: boolean;
  readonly expectRoofLeaks?: boolean;
  readonly expectDoorIssues?: boolean;
  readonly expectStairHeadroomIssues?: boolean;
  readonly expectUnreachableDoors?: boolean;
};

export type TaskConstraints = {
  readonly minVoxels?: number;
  readonly maxVoxels?: number;
  readonly minSpan?: readonly [number, number, number];
  readonly requiredElements?: readonly string[];
  readonly minUniqueMaterials?: number;
  readonly requiredBlockPatterns?: readonly string[];
  readonly minDoors?: number;
  readonly minGlassBlocks?: number;
  readonly minLightBlocks?: number;
  readonly minStairBlocks?: number;
  readonly minWalkableCells?: number;
  /** Minimum fraction `[0..1]` of indoor walkable floor cells within lighting radius (<= 7 blocks). */
  readonly minInteriorLightCoverage?: number;
  readonly allowFloatingElements?: readonly string[];
  readonly minPreservationRecall?: number;
  readonly protectedElementPrefixes?: readonly string[];
  /** Optional hard minimum Architectural Geometric Sophistication (AGS, 0-100) to block minimal-box reward hacking. */
  readonly minAgsScore?: number;
};

export type ReplayableMutationAction =
  | { readonly type: "execute"; readonly script: string; readonly mode?: "replace" | "patch" }
  | { readonly type: "module_upsert"; readonly module: ModuleScriptInput };

export type ChiselBenchSubmission = {
  readonly taskId: string;
  readonly modelId?: string;
  readonly mode?: "replace" | "patch";
  readonly script?: string;
  readonly modules?: readonly ModuleScriptInput[];
  /** Ordered surviving mutating actions (post-undo) for 100% lossless offline replay. */
  readonly actions?: readonly ReplayableMutationAction[];
};

/**
 * Hydrated in-memory task record loaded from `dataset/tasks/`.
 */
export type ChiselBenchTask = {
  readonly id: string;
  readonly title: string;
  readonly track: BenchmarkTrack;
  readonly difficulty: TaskDifficulty;
  readonly split: DatasetSplit;
  readonly contentHash: string;
  readonly prompt: string;
  readonly initialSceneScript?: string;
  readonly initialBlueprintPath?: string;
  readonly initialModules?: readonly ModuleScriptInput[];
  readonly expectedInitialDefects?: ExpectedInitialDefects;
  readonly constraints: TaskConstraints;
  readonly referenceSubmission: ChiselBenchSubmission;
};

export type DatasetManifest = {
  readonly benchmarkName: "ChiselBench";
  readonly version: string;
  readonly generatedAt: string;
  readonly tasks: ReadonlyArray<{
    readonly id: string;
    readonly track: BenchmarkTrack;
    readonly split: DatasetSplit;
    readonly path: string;
    readonly contentHash: string;
  }>;
};

// ---------------- ChiselEnv Action / Observation Contract ----------------

export type EnvAction =
  | { readonly type: "execute"; readonly script: string; readonly mode?: "replace" | "patch" }
  | { readonly type: "module_upsert"; readonly module: ModuleScriptInput }
  | { readonly type: "module_read"; readonly moduleId: string }
  | { readonly type: "inspect_lint" }
  | {
      readonly type: "inspect_slice2d";
      readonly axis?: "y" | "x" | "z";
      readonly coord?: number;
      readonly maxGridSize?: number;
    }
  | { readonly type: "undo"; readonly steps?: number }
  | { readonly type: "finish" };

export type EnvStepResult = {
  readonly ok: boolean;
  readonly done: boolean;
  readonly revision: number;
  readonly voxelCount: number;
  readonly message: string;
  readonly lint?: VoxelLintReport;
  readonly sliceGrid?: string;
  readonly moduleScript?: string;
  readonly error?: string;
};

// ---------------- Evaluator & Prediction Audit Schemas ----------------

export type ConstraintCheckItem = {
  readonly evaluator: string;
  readonly name: string;
  readonly passed: boolean;
  readonly actual: string | number;
  readonly expected: string | number;
};

export type RoomTopologyReport = {
  readonly interiorFloorCells: number;
  readonly litInteriorCells: number;
  readonly interiorLightCoverage: number;
  readonly lightSourceCount: number;
};

export type EditLocalityReport = {
  readonly initialVoxelCount: number;
  readonly finalVoxelCount: number;
  readonly preservedVoxels: number;
  readonly preservationRecall: number;
  readonly jaccardIoU: number;
  readonly protectedChecksPassed: boolean;
  readonly protectedMismatches: number;
  readonly initialDefectCount: number;
  readonly finalDefectCount: number;
  readonly defectResolutionRate: number;
};

export type FailureTag =
  | "execution_error"
  | "regime_violation"
  | "floating_blocks"
  | "roof_leak"
  | "door_blocked"
  | "stair_headroom"
  | "unreachable_door"
  | "scale_mismatch"
  | "missing_element"
  | "missing_feature"
  | "low_walkability"
  | "low_light_coverage"
  | "edit_locality_violation"
  | "protected_module_modified"
  | "minimal_box";

/**
 * Standardized per-instance prediction row stored in `runs/<run_id>/predictions.jsonl`.
 * Modeled after SWE-bench & 3DCodeBench for zero-re-inference re-evaluation and `--resume`.
 */
export type PredictionRecord = {
  readonly instance_id: string;
  readonly sample_id?: number;
  readonly task_hash: string;
  readonly model: string;
  readonly regime: ToolRegime;
  readonly feedback: FeedbackRegime;
  readonly status: "completed" | "error";
  readonly error?: string;
  readonly turns_used: number;
  readonly inspect_calls: number;
  readonly undo_calls: number;
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly latency_ms: number;
  readonly submission: ChiselBenchSubmission;
  readonly attempts?: ReadonlyArray<{
    readonly turn: number;
    readonly executed: boolean;
    readonly strictPass: boolean;
    readonly compositeScore: number;
    readonly submission: ChiselBenchSubmission;
  }>;
};

/**
 * Standardized per-instance evaluation row stored in `runs/<run_id>/evaluations.jsonl`.
 */
export type EvaluationRecord = {
  readonly instance_id: string;
  readonly sample_id?: number;
  readonly task_hash: string;
  readonly title: string;
  readonly track: BenchmarkTrack;
  readonly difficulty: TaskDifficulty;
  readonly regime: ToolRegime;
  readonly executed: boolean;
  readonly executionError?: string;
  readonly executionMs: number;
  readonly voxelCount: number;
  readonly uniqueMaterials: number;
  readonly bbox?: BoundingBox;
  readonly lint?: VoxelLintReport;
  readonly roomTopology?: RoomTopologyReport;
  readonly editLocality?: EditLocalityReport;
  readonly geometricRichness?: GeometricRichnessReport;
  readonly spatialSimilarity?: SpatialSimilarityReport;
  readonly constraintChecks: readonly ConstraintCheckItem[];
  readonly failureTags: readonly FailureTag[];
  readonly esr: number;
  readonly tsiScore: number;
  readonly fcsScore: number;
  readonly elpScore?: number;
  readonly agsScore?: number;
  readonly compositeScore: number;
  readonly strictPass: boolean;
  readonly finalEntries?: readonly VoxelSceneEntry[];
};

export type TrackSummary = {
  readonly track: BenchmarkTrack;
  readonly taskCount: number;
  readonly esrRate: number;
  readonly strictPassRate: number;
  readonly meanTsi: number;
  readonly meanFcs: number;
  readonly meanElp?: number;
  readonly meanAgs?: number;
  readonly meanComposite: number;
};

export type BenchmarkRunSummary = {
  readonly benchmarkName: "ChiselBench";
  readonly benchmarkVersion: "1.0.0";
  readonly timestamp: string;
  readonly label: string;
  readonly regime: ToolRegime;
  readonly taskCount: number;
  readonly overall: {
    readonly esrRate: number;
    readonly strictPassRate: number;
    readonly meanTsi: number;
    readonly meanFcs: number;
    readonly meanElp?: number;
    readonly meanAgs?: number;
    readonly meanComposite: number;
  };
  readonly byTrack: readonly TrackSummary[];
  readonly failureTaxonomy: Readonly<Record<string, number>>;
};
