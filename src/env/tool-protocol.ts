import type { EnvAction, EnvStepResult, FeedbackRegime, ToolRegime } from "../schema/types.ts";
import type { ChiselEnv } from "./chisel-env.ts";

export type OpenAiToolDefinition = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
  };
};

export type TrajectoryStep = {
  readonly step: number;
  readonly timestamp: string;
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly done: boolean;
  readonly revision: number;
  readonly voxelCount: number;
  readonly observation: string;
};

/**
 * Exports OpenAI / MCP-compatible tool definitions directly from `ChiselEnv`'s action space,
 * dynamically scoped by `ToolRegime` and `FeedbackRegime` (3DHarnessBench / OSWorld pattern).
 */
export function getEnvToolDefinitions(
  regime: ToolRegime,
  feedback: FeedbackRegime,
): OpenAiToolDefinition[] {
  const dslHint =
    regime === "full_dsl"
      ? "Supports full VoxelAPI (primitives + voxel.arch.*, voxel.sdf.*, voxel.curves.*, voxel.terrain.*, voxel.flora.*, voxel.shade.*)."
      : "STRICT primitive_only regime: only placeBlock, erase, fill, eraseFill, drawLine, drawBox, drawTable, drawChair are allowed.";

  const tools: OpenAiToolDefinition[] = [
    {
      type: "function",
      function: {
        name: "voxel_execute",
        description: `Execute a JavaScript build or patch script in VoxelSandbox. ${dslHint}`,
        parameters: {
          type: "object",
          properties: {
            mode: {
              type: "string",
              enum: ["replace", "patch"],
              description: "Use 'replace' for from-scratch builds or 'patch' to edit on top of the current scene.",
            },
            script: {
              type: "string",
              description: "Concise JavaScript code calling voxel.* methods.",
            },
          },
          required: ["script"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "voxel_module_upsert",
        description: `Create or update a single named blueprint module without modifying sibling modules. ${dslHint}`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "Module identifier (e.g. 'roof', 'interior')." },
            offset: {
              type: "array",
              items: { type: "number" },
              minItems: 3,
              maxItems: 3,
              description: "Optional world offset [x, y, z].",
            },
            rotationY: { type: "number", enum: [0, 90, 180, 270] },
            script: { type: "string", description: "Local-coordinate JavaScript script for this module." },
          },
          required: ["id", "script"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "voxel_module_read",
        description: "Read the current JavaScript source of an existing named module.",
        parameters: {
          type: "object",
          properties: {
            moduleId: { type: "string", description: "Module ID to read." },
          },
          required: ["moduleId"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "voxel_undo",
        description: "Revert the scene to a previous revision on the undo stack.",
        parameters: {
          type: "object",
          properties: {
            steps: { type: "integer", minimum: 1, description: "Number of revisions to undo (default 1)." },
          },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "finish",
        description: "Signal that the build or repair is complete and ready for final evaluation.",
        parameters: {
          type: "object",
          properties: {
            summary: { type: "string", description: "Brief summary of what was built or repaired." },
          },
        },
      },
    },
  ];

  if (feedback === "lint_only" || feedback === "lint_slice2d") {
    tools.push({
      type: "function",
      function: {
        name: "voxel_inspect_lint",
        description:
          "Run deterministic 3D topological & architectural lint (floating clusters, roof leaks, doorway clearance, stair headroom, walkability BFS).",
        parameters: { type: "object", properties: {} },
      },
    });
  }

  if (feedback === "lint_slice2d") {
    tools.push({
      type: "function",
      function: {
        name: "voxel_inspect_slice2d",
        description:
          "Render a coordinate-labeled 2D ASCII floor plan (axis='y') or vertical cross-section (axis='x'|'z') to inspect exact block coordinates.",
        parameters: {
          type: "object",
          properties: {
            axis: { type: "string", enum: ["y", "x", "z"], description: "Slice normal axis (default 'y')." },
            coord: { type: "integer", description: "Coordinate along axis (e.g. y=1 for ground floor)." },
            maxGridSize: { type: "integer", minimum: 16, maximum: 64 },
          },
        },
      },
    });
  }

  return tools;
}

function formatStepObservation(res: EnvStepResult): string {
  if (!res.ok) return `ERROR: ${res.error ?? res.message}`;
  const lines: string[] = [res.message];
  if (res.moduleScript !== undefined) {
    lines.push("```js", res.moduleScript.trim(), "```");
  }
  if (res.lint) {
    if (res.lint.floatingClusters.length > 0) {
      lines.push(`Floating clusters: ${JSON.stringify(res.lint.floatingClusters.slice(0, 4))}`);
    }
    if (res.lint.roofLeaks.length > 0) {
      lines.push(`Roof leaks: ${JSON.stringify(res.lint.roofLeaks.slice(0, 6))}`);
    }
    if (res.lint.doorIssues.length > 0) {
      lines.push(`Door issues: ${JSON.stringify(res.lint.doorIssues.slice(0, 4))}`);
    }
    if (res.lint.stairHeadroomIssues.length > 0) {
      lines.push(`Stair headroom issues: ${JSON.stringify(res.lint.stairHeadroomIssues.slice(0, 4))}`);
    }
    if (res.lint.unreachableDoors.length > 0) {
      lines.push(`Unreachable doors: ${JSON.stringify(res.lint.unreachableDoors.slice(0, 4))}`);
    }
  }
  if (res.sliceGrid) {
    lines.push("```text", res.sliceGrid, "```");
  }
  return lines.join("\n");
}

/**
 * Dispatches a single OpenAI/MCP tool call against `ChiselEnv` and returns a structured
 * `TrajectoryStep` for JSONL trajectory logging.
 */
export function dispatchEnvToolCall(
  env: ChiselEnv,
  stepIndex: number,
  toolName: string,
  rawArgs: string | Record<string, unknown>,
): { readonly step: TrajectoryStep; readonly result: EnvStepResult } {
  let args: Record<string, unknown> = {};
  if (typeof rawArgs === "string") {
    try {
      args = rawArgs.trim() ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
    } catch (err) {
      const msg = `Invalid JSON tool arguments for ${toolName}: ${err instanceof Error ? err.message : String(err)}`;
      const failRes: EnvStepResult = {
        ok: false,
        done: false,
        revision: env.getStats().revision,
        voxelCount: env.getEntries().length,
        message: msg,
        error: msg,
      };
      return {
        result: failRes,
        step: {
          step: stepIndex,
          timestamp: new Date().toISOString(),
          tool: toolName,
          args: { raw: rawArgs },
          ok: false,
          done: false,
          revision: failRes.revision,
          voxelCount: failRes.voxelCount,
          observation: `ERROR: ${msg}`,
        },
      };
    }
  } else {
    args = rawArgs;
  }

  let action: EnvAction;
  switch (toolName) {
    case "voxel_execute":
      action = {
        type: "execute",
        script: String(args.script ?? ""),
        mode: args.mode === "patch" ? "patch" : "replace",
      };
      break;
    case "voxel_module_upsert":
      action = {
        type: "module_upsert",
        module: {
          id: String(args.id ?? ""),
          script: String(args.script ?? ""),
          ...(Array.isArray(args.offset) && args.offset.length === 3
            ? { offset: [Number(args.offset[0]), Number(args.offset[1]), Number(args.offset[2])] as [number, number, number] }
            : {}),
          ...(args.rotationY === 0 || args.rotationY === 90 || args.rotationY === 180 || args.rotationY === 270
            ? { rotationY: args.rotationY }
            : {}),
        },
      };
      break;
    case "voxel_module_read":
      action = { type: "module_read", moduleId: String(args.moduleId ?? "") };
      break;
    case "voxel_inspect_lint":
      action = { type: "inspect_lint" };
      break;
    case "voxel_inspect_slice2d":
      action = {
        type: "inspect_slice2d",
        axis: args.axis === "x" || args.axis === "z" ? args.axis : "y",
        ...(typeof args.coord === "number" ? { coord: args.coord } : {}),
        ...(typeof args.maxGridSize === "number" ? { maxGridSize: args.maxGridSize } : {}),
      };
      break;
    case "voxel_undo":
      action = { type: "undo", steps: typeof args.steps === "number" ? args.steps : 1 };
      break;
    case "finish":
      action = { type: "finish" };
      break;
    default: {
      const msg = `Unknown tool "${toolName}".`;
      const failRes: EnvStepResult = {
        ok: false,
        done: false,
        revision: env.getStats().revision,
        voxelCount: env.getEntries().length,
        message: msg,
        error: msg,
      };
      return {
        result: failRes,
        step: {
          step: stepIndex,
          timestamp: new Date().toISOString(),
          tool: toolName,
          args,
          ok: false,
          done: false,
          revision: failRes.revision,
          voxelCount: failRes.voxelCount,
          observation: `ERROR: ${msg}`,
        },
      };
    }
  }

  const result = env.step(action);
  const observation = formatStepObservation(result);
  return {
    result,
    step: {
      step: stepIndex,
      timestamp: new Date().toISOString(),
      tool: toolName,
      args,
      ok: result.ok,
      done: result.done,
      revision: result.revision,
      voxelCount: result.voxelCount,
      observation,
    },
  };
}
