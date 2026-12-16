import fs from "node:fs";
import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { VoxelSandbox } from "../engine/voxel/sandbox.ts";
import {
  assembleSceneEntries,
  compileVoxelModule,
  normalizeModuleId,
  normalizeOffset,
  normalizeRotationY,
} from "../engine/voxel/modules.ts";
import {
  renderVoxelSlice2D,
  type VoxelLintReport,
} from "../engine/voxel/linter.ts";
import { decodeMinecraftBlueprint } from "../engine/voxel/io/index.ts";
import type {
  ChiselBenchSubmission,
  ChiselBenchTask,
  EnvAction,
  EnvStepResult,
  EvaluationRecord,
  FeedbackRegime,
  ModuleScriptInput,
  ReplayableMutationAction,
  ToolRegime,
} from "../schema/types.ts";
import {
  buildFailedEvaluation,
  evaluateScene,
  runStructuralLint,
  validateToolRegime,
} from "../evaluators/index.ts";

export type ChiselEnvConfig = {
  readonly regime?: ToolRegime;
  readonly feedback?: FeedbackRegime;
  readonly timeoutMs?: number;
  readonly maxHistory?: number;
};

type SceneRevision = {
  readonly revision: number;
  readonly baseEntries: readonly VoxelSceneEntry[];
  readonly moduleOrder: readonly string[];
  readonly moduleScripts: Readonly<Record<string, ModuleScriptInput>>;
  readonly moduleEntries: Readonly<Record<string, readonly VoxelSceneEntry[]>>;
  readonly actions: readonly ReplayableMutationAction[];
};

/**
 * Stateful, model-agnostic 3D architectural evaluation environment.
 * Exposes a clean Gym/Agent-style interface: `reset(task)` -> `step(action)` -> `evaluate()`.
 * Supports `.schem`/`.litematic` initial blueprints, modular editing, lint/slice inspection,
 * undo, and lossless `exportSubmission()` for 100% deterministic offline replay parity.
 */
export class ChiselEnv {
  private readonly regime: ToolRegime;
  private readonly feedback: FeedbackRegime;
  private readonly sandbox: VoxelSandbox;
  private readonly maxHistory: number;

  private task?: ChiselBenchTask;
  private initialEntries: VoxelSceneEntry[] = [];
  private initialLint?: VoxelLintReport;
  private current: SceneRevision = {
    revision: 0,
    baseEntries: [],
    moduleOrder: [],
    moduleScripts: {},
    moduleEntries: {},
    actions: [],
  };
  private history: SceneRevision[] = [];
  private done = false;
  private lastExecutionMs = 0;
  private inspectCalls = 0;
  private undoCalls = 0;

  constructor(config: ChiselEnvConfig = {}) {
    this.regime = config.regime ?? "full_dsl";
    this.feedback = config.feedback ?? "lint_slice2d";
    this.sandbox = new VoxelSandbox({ timeoutMs: config.timeoutMs ?? 15_000 });
    this.maxHistory = config.maxHistory ?? 16;
  }

  public reset(task: ChiselBenchTask): EnvStepResult {
    this.task = task;
    this.history = [];
    this.done = false;
    this.lastExecutionMs = 0;
    this.inspectCalls = 0;
    this.undoCalls = 0;

    let baseEntries: VoxelSceneEntry[] = [];
    const moduleOrder: string[] = [];
    const moduleScripts: Record<string, ModuleScriptInput> = {};
    const moduleEntries: Record<string, VoxelSceneEntry[]> = {};

    if (task.initialBlueprintPath) {
      const bytes = fs.readFileSync(task.initialBlueprintPath);
      const decoded = decodeMinecraftBlueprint(bytes, task.initialBlueprintPath);
      baseEntries = decoded.entries;
    } else if (task.initialModules && task.initialModules.length > 0) {
      for (const mod of task.initialModules) {
        const id = normalizeModuleId(mod.id);
        const offset = normalizeOffset(mod.offset);
        const rotationY = normalizeRotationY(mod.rotationY);
        const compiled = compileVoxelModule(
          this.sandbox,
          id,
          mod.script,
          { offset, rotationY },
          { name: mod.name, description: mod.description, updatedAt: 0 },
        );
        if (!moduleOrder.includes(id)) moduleOrder.push(id);
        moduleScripts[id] = { ...mod, id, offset, rotationY };
        moduleEntries[id] = compiled.worldEntries;
      }
    } else if (task.initialSceneScript) {
      const res = this.sandbox.execute(task.initialSceneScript, []);
      baseEntries = res.entries;
    }

    this.current = {
      revision: 0,
      baseEntries,
      moduleOrder,
      moduleScripts,
      moduleEntries,
      actions: [],
    };

    const entries = this.getEntries();
    this.initialEntries = entries;
    this.initialLint =
      task.track === "spatial_repair" || task.track === "modular_edit"
        ? runStructuralLint(entries, task.constraints)
        : undefined;

    return {
      ok: true,
      done: false,
      revision: 0,
      voxelCount: entries.length,
      message: `Initialized task "${task.id}" (${entries.length} initial voxels).`,
      ...(this.initialLint && this.feedback !== "single_shot" ? { lint: this.initialLint } : {}),
    };
  }

  public getEntries(): VoxelSceneEntry[] {
    return assembleSceneEntries(
      this.current.baseEntries,
      this.current.moduleOrder,
      this.current.moduleEntries,
    );
  }

  public getInitialEntries(): readonly VoxelSceneEntry[] {
    return this.initialEntries;
  }

  public getInitialLint(): VoxelLintReport | undefined {
    return this.initialLint;
  }

  public getStats(): {
    readonly revision: number;
    readonly inspectCalls: number;
    readonly undoCalls: number;
  } {
    return {
      revision: this.current.revision,
      inspectCalls: this.inspectCalls,
      undoCalls: this.undoCalls,
    };
  }

  private pushHistory(): void {
    this.history.push(this.current);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
  }

  public step(action: EnvAction): EnvStepResult {
    if (!this.task) {
      throw new Error("ChiselEnv.step() called before reset(task).");
    }

    switch (action.type) {
      case "finish": {
        this.done = true;
        return {
          ok: true,
          done: true,
          revision: this.current.revision,
          voxelCount: this.getEntries().length,
          message: "Episode finished.",
        };
      }

      case "module_read": {
        const id = normalizeModuleId(action.moduleId);
        const mod = this.current.moduleScripts[id];
        if (!mod) {
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: `Module "${id}" not found.`,
            error: `Module "${id}" not found.`,
          };
        }
        return {
          ok: true,
          done: this.done,
          revision: this.current.revision,
          voxelCount: this.getEntries().length,
          message: `Read module "${id}".`,
          moduleScript: mod.script,
        };
      }

      case "inspect_lint": {
        if (this.feedback === "single_shot") {
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: "inspect_lint is disabled in single_shot feedback regime.",
            error: "inspect_lint disabled in single_shot regime.",
          };
        }
        this.inspectCalls++;
        const entries = this.getEntries();
        const lint = runStructuralLint(entries, this.task.constraints);
        return {
          ok: true,
          done: this.done,
          revision: this.current.revision,
          voxelCount: entries.length,
          message: lint.summary,
          lint,
        };
      }

      case "inspect_slice2d": {
        if (this.feedback !== "lint_slice2d") {
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: `inspect_slice2d is disabled in ${this.feedback} feedback regime.`,
            error: `inspect_slice2d disabled in ${this.feedback} regime.`,
          };
        }
        this.inspectCalls++;
        const entries = this.getEntries();
        const slice = renderVoxelSlice2D(entries, {
          axis: action.axis ?? "y",
          ...(action.coord !== undefined ? { coord: action.coord } : {}),
          maxGridSize: action.maxGridSize ?? 32,
        });
        return {
          ok: true,
          done: this.done,
          revision: this.current.revision,
          voxelCount: entries.length,
          message: `Rendered 2D slice (${slice.axis}=${slice.coord}).`,
          sliceGrid: slice.grid,
        };
      }

      case "undo": {
        const steps = Math.max(1, Math.floor(action.steps ?? 1));
        if (this.history.length === 0) {
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: "Undo stack is empty.",
            error: "Nothing to undo.",
          };
        }
        this.undoCalls++;
        let popped = this.current;
        for (let i = 0; i < steps && this.history.length > 0; i++) {
          popped = this.history.pop()!;
        }
        this.current = popped;
        const entries = this.getEntries();
        return {
          ok: true,
          done: this.done,
          revision: this.current.revision,
          voxelCount: entries.length,
          message: `Reverted to revision ${this.current.revision} (${entries.length} voxels).`,
        };
      }

      case "execute": {
        try {
          validateToolRegime(action.script, this.regime);
          const seed = action.mode === "patch" ? this.getEntries() : [];
          const res = this.sandbox.execute(action.script, seed);
          this.pushHistory();
          this.lastExecutionMs = res.stats.executionMs;
          const recordedAction: ReplayableMutationAction = {
            type: "execute",
            script: action.script,
            mode: action.mode ?? "replace",
          };
          this.current = {
            revision: this.current.revision + 1,
            baseEntries: res.entries,
            moduleOrder: [],
            moduleScripts: {},
            moduleEntries: {},
            actions:
              action.mode === "patch"
                ? [...this.current.actions, recordedAction]
                : [recordedAction],
          };
          return {
            ok: true,
            done: this.done,
            revision: this.current.revision,
            voxelCount: res.entries.length,
            message: `Executed script (${res.entries.length} voxels in ${res.stats.executionMs}ms).`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: msg,
            error: msg,
          };
        }
      }

      case "module_upsert": {
        try {
          validateToolRegime(action.module.script, this.regime);
          const id = normalizeModuleId(action.module.id);
          const existing = this.current.moduleScripts[id];
          const offset = normalizeOffset(action.module.offset ?? existing?.offset);
          const rotationY = normalizeRotationY(action.module.rotationY ?? existing?.rotationY);
          const compiled = compileVoxelModule(
            this.sandbox,
            id,
            action.module.script,
            { offset, rotationY },
            {
              name: action.module.name ?? existing?.name,
              description: action.module.description ?? existing?.description,
              updatedAt: this.current.revision + 1,
            },
          );
          this.pushHistory();
          this.lastExecutionMs = compiled.stats.executionMs;
          const nextOrder = this.current.moduleOrder.includes(id)
            ? [...this.current.moduleOrder]
            : [...this.current.moduleOrder, id];
          const normalizedMod: ModuleScriptInput = { ...action.module, id, offset, rotationY };
          this.current = {
            revision: this.current.revision + 1,
            baseEntries: this.current.baseEntries,
            moduleOrder: nextOrder,
            moduleScripts: {
              ...this.current.moduleScripts,
              [id]: normalizedMod,
            },
            moduleEntries: {
              ...this.current.moduleEntries,
              [id]: compiled.worldEntries,
            },
            actions: [
              ...this.current.actions,
              { type: "module_upsert", module: normalizedMod },
            ],
          };
          const total = this.getEntries().length;
          return {
            ok: true,
            done: this.done,
            revision: this.current.revision,
            voxelCount: total,
            message: `Upserted module "${id}" (${compiled.worldEntries.length} voxels, scene total ${total}).`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            done: this.done,
            revision: this.current.revision,
            voxelCount: this.getEntries().length,
            message: msg,
            error: msg,
          };
        }
      }
    }
  }

  /**
   * Exports the exact surviving (post-undo) mutating action sequence as a `ChiselBenchSubmission`,
   * guaranteeing 100% deterministic parity between live `ChiselEnv` evaluation and offline replay.
   */
  public exportSubmission(modelId?: string): ChiselBenchSubmission {
    if (!this.task) {
      throw new Error("ChiselEnv.exportSubmission() called before reset(task).");
    }
    const acts = this.current.actions;
    if (acts.length === 0) {
      return { taskId: this.task.id, ...(modelId ? { modelId } : {}), script: "" };
    }
    if (acts.length === 1 && acts[0]!.type === "execute") {
      return {
        taskId: this.task.id,
        ...(modelId ? { modelId } : {}),
        mode: acts[0]!.mode ?? "replace",
        script: acts[0]!.script,
      };
    }
    if (acts.every((a) => a.type === "module_upsert")) {
      const byId = new Map<string, ModuleScriptInput>();
      for (const a of acts) {
        if (a.type === "module_upsert") byId.set(a.module.id, a.module);
      }
      return {
        taskId: this.task.id,
        ...(modelId ? { modelId } : {}),
        mode: "patch",
        modules: Array.from(byId.values()),
      };
    }
    return {
      taskId: this.task.id,
      ...(modelId ? { modelId } : {}),
      mode: "patch",
      actions: [...acts],
    };
  }

  /**
   * Convenience helper to apply a complete `ChiselBenchSubmission` in one shot on top of a reset env.
   */
  public applySubmission(submission: ChiselBenchSubmission): EnvStepResult {
    if (!this.task) {
      throw new Error("ChiselEnv.applySubmission() called before reset(task).");
    }

    if (submission.actions && submission.actions.length > 0) {
      let lastRes: EnvStepResult = {
        ok: true,
        done: false,
        revision: this.current.revision,
        voxelCount: this.getEntries().length,
        message: "No actions provided.",
      };
      for (const act of submission.actions) {
        lastRes = this.step(act);
        if (!lastRes.ok) return lastRes;
      }
      return lastRes;
    }

    const isEdit = this.task.track === "spatial_repair" || this.task.track === "modular_edit";
    const mode = submission.mode ?? (isEdit ? "patch" : "replace");

    if (submission.modules && submission.modules.length > 0) {
      if (mode === "replace") {
        this.pushHistory();
        this.current = {
          revision: this.current.revision + 1,
          baseEntries: [],
          moduleOrder: [],
          moduleScripts: {},
          moduleEntries: {},
          actions: [],
        };
      }
      let lastRes: EnvStepResult = {
        ok: true,
        done: false,
        revision: this.current.revision,
        voxelCount: this.getEntries().length,
        message: "No modules provided.",
      };
      for (const mod of submission.modules) {
        lastRes = this.step({ type: "module_upsert", module: mod });
        if (!lastRes.ok) return lastRes;
      }
      return lastRes;
    }

    if (submission.script !== undefined) {
      return this.step({ type: "execute", script: submission.script, mode });
    }

    return {
      ok: false,
      done: false,
      revision: this.current.revision,
      voxelCount: this.getEntries().length,
      message: "Submission must provide `script`, `modules`, or `actions`.",
      error: "Submission must provide `script`, `modules`, or `actions`.",
    };
  }

  public evaluate(options: { readonly keepFinalEntries?: boolean } = {}): EvaluationRecord {
    if (!this.task) {
      throw new Error("ChiselEnv.evaluate() called before reset(task).");
    }
    return evaluateScene({
      task: this.task,
      regime: this.regime,
      finalEntries: this.getEntries(),
      executionMs: this.lastExecutionMs,
      initialEntries: this.initialEntries,
      initialLint: this.initialLint,
      keepFinalEntries: options.keepFinalEntries,
    });
  }

  /**
   * Static one-call evaluator for offline scoring of a single `(task, submission)` pair.
   */
  public static evaluateSubmission(
    task: ChiselBenchTask,
    submission: ChiselBenchSubmission,
    config: ChiselEnvConfig & { readonly keepFinalEntries?: boolean } = {},
  ): EvaluationRecord {
    const env = new ChiselEnv(config);
    env.reset(task);
    const stepRes = env.applySubmission(submission);
    if (!stepRes.ok) {
      return buildFailedEvaluation({
        task,
        regime: config.regime ?? "full_dsl",
        error: stepRes.error ?? stepRes.message,
      });
    }
    return env.evaluate({ keepFinalEntries: config.keepFinalEntries });
  }
}
