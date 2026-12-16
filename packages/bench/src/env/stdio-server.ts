import readline from "node:readline";
import type {
  DatasetSplit,
  EnvAction,
  FeedbackRegime,
  ToolRegime,
} from "../schema/types.ts";
import { DEFAULT_DATASET_DIR, loadDatasetTasks } from "../dataset/loader.ts";
import { ChiselEnv } from "./chisel-env.ts";
import { dispatchEnvToolCall, getEnvToolDefinitions } from "./tool-protocol.ts";

export type StdioRpcRequest = {
  readonly id?: string | number;
  readonly method:
    | "list_tasks"
    | "tools"
    | "reset"
    | "step"
    | "tool_call"
    | "evaluate"
    | "export_submission"
    | "close";
  readonly params?: Record<string, unknown>;
};

export type StdioRpcResponse = {
  readonly id?: string | number;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
};

/**
 * Zero-dependency NDJSON Stdio RPC server exposing `ChiselEnv` to external Python / Go / Rust
 * agent & RL harnesses (Gym / OpenHands / VERL / Inspect AI / LangGraph).
 *
 * Protocol: one JSON object per line on stdin -> one JSON object per line on stdout.
 */
export function startStdioEnvServer(options: {
  readonly datasetDir?: string;
  readonly regime?: ToolRegime;
  readonly feedback?: FeedbackRegime;
} = {}): void {
  const datasetDir = options.datasetDir ?? DEFAULT_DATASET_DIR;
  let regime: ToolRegime = options.regime ?? "full_dsl";
  let feedback: FeedbackRegime = options.feedback ?? "lint_slice2d";

  const tasks = loadDatasetTasks({ datasetDir });
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  let env = new ChiselEnv({ regime, feedback });
  let stepCounter = 0;

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  const send = (resp: StdioRpcResponse) => {
    process.stdout.write(`${JSON.stringify(resp)}\n`);
  };

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let req: StdioRpcRequest;
    try {
      req = JSON.parse(trimmed) as StdioRpcRequest;
    } catch (err) {
      send({
        ok: false,
        error: `Invalid JSON request: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const p = req.params ?? {};
    try {
      switch (req.method) {
        case "list_tasks": {
          const split = p.split as DatasetSplit | undefined;
          const track = typeof p.track === "string" ? p.track : undefined;
          const filtered = tasks.filter(
            (t) => (!split || t.split === split) && (!track || t.track === track),
          );
          send({
            id: req.id,
            ok: true,
            result: filtered.map((t) => ({
              id: t.id,
              title: t.title,
              track: t.track,
              difficulty: t.difficulty,
              split: t.split,
              contentHash: t.contentHash,
              prompt: t.prompt,
            })),
          });
          return;
        }

        case "tools": {
          send({
            id: req.id,
            ok: true,
            result: getEnvToolDefinitions(regime, feedback),
          });
          return;
        }

        case "reset": {
          const taskId = String(p.task_id ?? p.taskId ?? "");
          const task = taskById.get(taskId);
          if (!task) {
            send({ id: req.id, ok: false, error: `Unknown task_id "${taskId}".` });
            return;
          }
          if (p.regime === "full_dsl" || p.regime === "primitive_only") {
            regime = p.regime;
          }
          if (
            p.feedback === "single_shot" ||
            p.feedback === "lint_only" ||
            p.feedback === "lint_slice2d"
          ) {
            feedback = p.feedback;
          }
          env = new ChiselEnv({ regime, feedback });
          stepCounter = 0;
          const init = env.reset(task);
          send({
            id: req.id,
            ok: true,
            result: {
              task: {
                id: task.id,
                title: task.title,
                track: task.track,
                difficulty: task.difficulty,
                split: task.split,
                prompt: task.prompt,
                contentHash: task.contentHash,
              },
              observation: init,
            },
          });
          return;
        }

        case "step": {
          const action = p.action as EnvAction | undefined;
          if (!action || typeof action.type !== "string") {
            send({ id: req.id, ok: false, error: "Missing params.action" });
            return;
          }
          const res = env.step(action);
          send({ id: req.id, ok: true, result: res });
          return;
        }

        case "tool_call": {
          stepCounter++;
          const name = String(p.name ?? "");
          const args = (p.arguments ?? {}) as string | Record<string, unknown>;
          const out = dispatchEnvToolCall(env, stepCounter, name, args);
          send({ id: req.id, ok: true, result: out });
          return;
        }

        case "evaluate": {
          const evalRec = env.evaluate({ keepFinalEntries: false });
          send({ id: req.id, ok: true, result: evalRec });
          return;
        }

        case "export_submission": {
          const modelId = typeof p.model_id === "string" ? p.model_id : undefined;
          send({ id: req.id, ok: true, result: env.exportSubmission(modelId) });
          return;
        }

        case "close": {
          send({ id: req.id, ok: true, result: { closed: true } });
          rl.close();
          return;
        }

        default:
          send({ id: req.id, ok: false, error: `Unknown method "${String(req.method)}".` });
      }
    } catch (err) {
      send({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
