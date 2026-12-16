export type TrackName =
  | "arch_gen"
  | "spatial_repair"
  | "modular_edit"
  | "organic_sculpt";

export type TrackSummary = {
  readonly track: TrackName;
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
  readonly benchmarkName: string;
  readonly benchmarkVersion: string;
  readonly timestamp: string;
  readonly label: string;
  readonly regime: "full_dsl" | "primitive_only";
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
  readonly failureTaxonomy: Record<string, number>;
};

export type ExtendedRunStats = {
  readonly totalEvaluations: number;
  readonly uniqueTasks: number;
  readonly samplesPerTask: number;
  readonly strictPassCount: number;
  readonly wilson95CI: readonly [number, number];
  readonly passAtK?: Record<string, number>;
  readonly totalPromptTokens?: number;
  readonly totalCompletionTokens?: number;
  readonly estimatedCostUsd?: number;
  readonly meanLatencyMs?: number;
};

export type RunManifest = {
  readonly mode?: string;
  readonly label?: string;
  readonly model?: string;
  readonly agentMode?: string;
  readonly regime?: string;
  readonly feedback?: string;
  readonly maxTurns?: number;
  readonly taskCount?: number;
  readonly evaluatedAt?: string;
  readonly completedAt?: string;
};

export type RunListItem = {
  readonly runId: string;
  readonly summary: BenchmarkRunSummary;
  readonly stats?: ExtendedRunStats;
  readonly manifest?: RunManifest;
  readonly vlmGatedAesthetic?: number;
  readonly hasArtifacts: boolean;
  readonly hasTrajectories: boolean;
  readonly estimatedCostUsd: number;
  readonly isBaseline: boolean;
};

export type ConstraintCheck = {
  readonly evaluator: string;
  readonly name: string;
  readonly passed: boolean;
  readonly actual: string | number;
  readonly expected: string | number;
};

export type EvaluationRecord = {
  readonly instance_id: string;
  readonly sample_id?: number;
  readonly title: string;
  readonly track: TrackName;
  readonly difficulty: "easy" | "medium" | "hard";
  readonly regime: string;
  readonly executed: boolean;
  readonly executionError?: string;
  readonly executionMs: number;
  readonly voxelCount: number;
  readonly uniqueMaterials: number;
  readonly esr: number;
  readonly tsiScore: number;
  readonly fcsScore: number;
  readonly elpScore?: number;
  readonly agsScore?: number;
  readonly compositeScore: number;
  readonly strictPass: boolean;
  readonly failureTags: readonly string[];
  readonly constraintChecks: readonly ConstraintCheck[];
  readonly artifacts?: {
    readonly svg?: boolean;
    readonly png?: boolean;
    readonly slice?: boolean;
    readonly schem?: boolean;
  };
};

export type RunDetail = {
  readonly run: RunListItem;
  readonly evaluations: readonly EvaluationRecord[];
};

export type DatasetOverview = {
  readonly version: string;
  readonly totalTasks: number;
  readonly splits: Record<string, number>;
  readonly tracks: Record<string, number>;
  readonly difficulties: Record<string, number>;
  readonly schemTasks: number;
};

export type CompareResult = {
  readonly runA: string;
  readonly runB: string;
  readonly sharedTasks: number;
  readonly passRateA: number;
  readonly passRateB: number;
  readonly deltaPassRate: number;
  readonly meanCompositeA: number;
  readonly meanCompositeB: number;
  readonly deltaComposite: number;
  readonly gained: readonly string[];
  readonly regressed: readonly string[];
  readonly bothPass: readonly string[];
  readonly bothFail: readonly string[];
  readonly mcnemarPValue: number;
};

export type BenchmarkJob = {
  readonly id: string;
  readonly kind: "validate" | "eval_baseline" | "run_llm";
  readonly title: string;
  readonly commandPreview: string;
  readonly status: "running" | "completed" | "failed";
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly exitCode?: number;
  readonly logs: readonly string[];
  readonly runId?: string;
};
