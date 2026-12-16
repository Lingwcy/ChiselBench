import type { TrajectoryStep } from "../env/tool-protocol.ts";
import type { EvaluationRecord } from "../schema/types.ts";

export type EpisodeTrajectorySummary = {
  readonly instanceId: string;
  readonly totalSteps: number;
  readonly inspectSteps: number;
  readonly mutateSteps: number;
  readonly undoSteps: number;
  readonly failedSteps: number;
  readonly firstMutateStep: number | null;
  readonly calledFinish: boolean;
  /** True if the agent encountered at least one failed step or failed lint and later mutated/recovered. */
  readonly attemptedRecovery: boolean;
  /** True if the agent had an earlier error/lint failure and finished with strictPass=true. */
  readonly selfCorrectedToPass: boolean;
  /** True if the episode ended with zero mutations (budget exhausted on pure inspection). */
  readonly zeroMutationExhaustion: boolean;
};

export type RunTrajectoryAnalytics = {
  readonly episodeCount: number;
  readonly totalSteps: number;
  readonly meanStepsPerEpisode: number;
  readonly medianFirstMutateStep: number | null;
  readonly toolDistribution: Readonly<Record<string, number>>;
  readonly inspectToMutateRatio: number;
  readonly stepErrorRatePct: number;
  readonly errorRecoveryRatePct: number;
  readonly selfCorrectionPassRatePct: number;
  readonly zeroMutationRatePct: number;
  readonly finishCallRatePct: number;
  readonly episodes: readonly EpisodeTrajectorySummary[];
};

const INSPECT_TOOLS = new Set(["voxel_inspect_lint", "voxel_inspect_slice2d", "voxel_module_read"]);
const MUTATE_TOOLS = new Set(["voxel_execute", "voxel_module_upsert"]);

function pct(num: number, denom: number): number {
  if (denom <= 0) return 0;
  return Math.round((num / denom) * 1000) / 10;
}

function median(nums: readonly number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 10) / 10
    : sorted[mid]!;
}

export function analyzeEpisodeTrajectory(
  instanceId: string,
  steps: readonly TrajectoryStep[],
  evalRecord?: EvaluationRecord,
): EpisodeTrajectorySummary {
  let inspectSteps = 0;
  let mutateSteps = 0;
  let undoSteps = 0;
  let failedSteps = 0;
  let firstMutateStep: number | null = null;
  let calledFinish = false;
  let sawErrorOrBadLint = false;
  let attemptedRecovery = false;

  for (const st of steps) {
    if (INSPECT_TOOLS.has(st.tool)) inspectSteps++;
    if (MUTATE_TOOLS.has(st.tool)) {
      mutateSteps++;
      if (firstMutateStep === null) firstMutateStep = st.step;
      if (sawErrorOrBadLint) attemptedRecovery = true;
    }
    if (st.tool === "voxel_undo") {
      undoSteps++;
      if (sawErrorOrBadLint) attemptedRecovery = true;
    }
    if (st.tool === "finish") calledFinish = true;

    if (!st.ok) {
      failedSteps++;
      sawErrorOrBadLint = true;
    } else if (st.tool === "voxel_inspect_lint") {
      const firstLine = st.observation.split("\n")[0] ?? "";
      const hasExplicitDefects =
        /^(?:Floating clusters|Roof leaks|Door issues|Stair headroom issues|Unreachable doors):/m.test(
          st.observation,
        );
      const summaryFailed =
        /\bfail(?:ed)?\b|\bissue(?:s)?\b/i.test(firstLine) && !/\b0\s+issue/i.test(firstLine);
      if (hasExplicitDefects || summaryFailed) {
        sawErrorOrBadLint = true;
      }
    }
  }

  return {
    instanceId,
    totalSteps: steps.length,
    inspectSteps,
    mutateSteps,
    undoSteps,
    failedSteps,
    firstMutateStep,
    calledFinish,
    attemptedRecovery,
    selfCorrectedToPass: Boolean(sawErrorOrBadLint && attemptedRecovery && evalRecord?.strictPass),
    zeroMutationExhaustion: mutateSteps === 0,
  };
}

export function analyzeRunTrajectories(
  trajectoriesByInstance: ReadonlyMap<string, readonly TrajectoryStep[]>,
  evaluations?: readonly EvaluationRecord[],
): RunTrajectoryAnalytics {
  const evalMap = new Map((evaluations ?? []).map((e) => [e.instance_id, e]));
  const toolDistribution: Record<string, number> = {};
  const episodes: EpisodeTrajectorySummary[] = [];

  let totalSteps = 0;
  let totalInspect = 0;
  let totalMutate = 0;
  let totalFailedSteps = 0;
  let episodesWithErrors = 0;
  let episodesRecovered = 0;
  let selfCorrectedPasses = 0;
  let zeroMutationCount = 0;
  let finishCount = 0;
  const firstMutateSteps: number[] = [];

  for (const [instanceId, steps] of trajectoriesByInstance) {
    for (const st of steps) {
      toolDistribution[st.tool] = (toolDistribution[st.tool] ?? 0) + 1;
    }
    const ep = analyzeEpisodeTrajectory(instanceId, steps, evalMap.get(instanceId));
    episodes.push(ep);
    totalSteps += ep.totalSteps;
    totalInspect += ep.inspectSteps;
    totalMutate += ep.mutateSteps;
    totalFailedSteps += ep.failedSteps;
    if (ep.firstMutateStep !== null) firstMutateSteps.push(ep.firstMutateStep);
    if (ep.failedSteps > 0 || ep.attemptedRecovery) {
      episodesWithErrors++;
      if (ep.attemptedRecovery) episodesRecovered++;
    }
    if (ep.selfCorrectedToPass) selfCorrectedPasses++;
    if (ep.zeroMutationExhaustion) zeroMutationCount++;
    if (ep.calledFinish) finishCount++;
  }

  const n = episodes.length;
  return {
    episodeCount: n,
    totalSteps,
    meanStepsPerEpisode: n > 0 ? Math.round((totalSteps / n) * 10) / 10 : 0,
    medianFirstMutateStep: median(firstMutateSteps),
    toolDistribution,
    inspectToMutateRatio:
      totalMutate > 0 ? Math.round((totalInspect / totalMutate) * 100) / 100 : totalInspect,
    stepErrorRatePct: pct(totalFailedSteps, totalSteps),
    errorRecoveryRatePct: pct(episodesRecovered, episodesWithErrors),
    selfCorrectionPassRatePct: pct(selfCorrectedPasses, n),
    zeroMutationRatePct: pct(zeroMutationCount, n),
    finishCallRatePct: pct(finishCount, n),
    episodes,
  };
}
