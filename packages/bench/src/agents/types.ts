import type {
  ChiselBenchTask,
  FeedbackRegime,
  ToolRegime,
} from "../schema/types.ts";
import type { ChiselEnv } from "../env/chisel-env.ts";
import type { TrajectoryStep } from "../env/tool-protocol.ts";

export type AgentRunContext = {
  readonly regime: ToolRegime;
  readonly feedback: FeedbackRegime;
  readonly maxTurns: number;
  readonly sampleId: number;
};

export type AgentEpisodeResult = {
  readonly turnsUsed: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly trajectory?: readonly TrajectoryStep[];
};

/**
 * Model-agnostic pluggable Agent interface (OSWorld-V2 / 3DHarnessBench pattern).
 * Implement this 1-method contract to benchmark any external agent framework
 * (LangGraph, Codex, Claude Code, custom ReAct loops, etc.) directly against `ChiselEnv`.
 */
export interface ChiselAgentAdapter {
  readonly name: string;
  runEpisode(
    task: ChiselBenchTask,
    env: ChiselEnv,
    ctx: AgentRunContext,
  ): Promise<AgentEpisodeResult>;
}
