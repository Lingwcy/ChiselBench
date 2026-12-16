import fs from "node:fs";
import path from "node:path";
import type {
  ChiselBenchSubmission,
  ChiselBenchTask,
  EvaluationRecord,
  FeedbackRegime,
  ModuleScriptInput,
  PredictionRecord,
  ToolRegime,
} from "../schema/types.ts";
import { ChiselEnv } from "../env/chisel-env.ts";
import { evaluateBatchIsolated } from "../env/isolated-eval.ts";
import {
  dispatchEnvToolCall,
  getEnvToolDefinitions,
  type OpenAiToolDefinition,
  type TrajectoryStep,
} from "../env/tool-protocol.ts";
import {
  appendJsonl,
  readJsonl,
  stripEntriesForStorage,
  writeEvaluationArtifacts,
  writeJsonl,
  writeRunManifest,
  writeRunSummary,
} from "../io/run-store.ts";
import { formatSummaryMarkdown, summarizeEvaluations } from "../evaluators/index.ts";
import {
  captureReproducibilityFingerprint,
  computeExtendedStats,
} from "../evaluators/stats.ts";

export type AgentMode = "tool_calling" | "json_loop";

type ToolCallPayload = {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
};

type ChatMessage =
  | { readonly role: "system" | "user"; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string | null;
      readonly tool_calls?: readonly ToolCallPayload[];
    }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

type ChatCompletionResponse = {
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: string | null;
      readonly tool_calls?: readonly ToolCallPayload[];
    };
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
  };
};

export type OpenAiRunnerOptions = {
  readonly tasks: readonly ChiselBenchTask[];
  readonly datasetManifestHash: string;
  readonly runDir: string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly regime: ToolRegime;
  readonly feedback: FeedbackRegime;
  readonly agentMode: AgentMode;
  readonly maxTurns: number;
  readonly maxTokens: number;
  /** Number of independent samples per task for unbiased pass@k (default 1). */
  readonly nSamples?: number;
  readonly concurrency?: number;
  readonly resume?: boolean;
  readonly exportArtifacts?: boolean;
  /** Run final evaluation inside isolated worker_threads V8 isolates (default false for speed, true for untrusted runs). */
  readonly isolatedEval?: boolean;
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
};

function buildSystemPrompt(regime: ToolRegime, agentMode: AgentMode): string {
  const lines = [
    "You are an expert 3D Minecraft spatial architect operating Chisel's VoxelSandbox.",
    "Core primitives (all accept [x,y,z] tuples):",
    "- voxel.setElementName(name), voxel.placeBlock([x,y,z], blockId, state?), voxel.erase([x,y,z])",
    "- voxel.fill([x1,y1,z1], [x2,y2,z2], blockId, state?), voxel.eraseFill([x1,y1,z1], [x2,y2,z2])",
    "- voxel.drawBox([x1,y1,z1], [x2,y2,z2], blockId, hollow?) (NOTE: hollow=true includes floor & ceiling caps; erase interior if needed)",
    "- voxel.drawLine(p1, p2, blockId), voxel.drawTable(pos, w, d, topMat, legMat), voxel.drawChair(pos, facing, stairMat)",
  ];

  if (regime === "full_dsl") {
    lines.push(
      "High-level Chisel DSL (available in full_dsl):",
      "- voxel.arch.roof({ bounds: [[x1,y,z1],[x2,y,z2]], style: 'gable'|'hip'|'chinese_curved', material, trimMaterial?, overhang?: 1, element: 'roof' }) (NOTE: pass y1===y2 at wallTopY+1 so roof seats flush on walls)",
      "- voxel.arch.placeDoor([x,y,z], { width: 1|2, facing: 'north'|'south'|'east'|'west', wallThickness?: 1, material, frameMaterial?, element? })",
      "- voxel.arch.placeWindow([x,y,z], { width, height, facing, wallThickness?: 1, glassMaterial, frameMaterial?, element? })",
      "- voxel.arch.staircase(from, to, { width?: 2|3, material, railingMaterial?, headroom?: 3, element? })",
      "- voxel.arch.fireplace([x,y,z], { facing, width?: 3, chimneyHeight?: 4, material, trimMaterial?, element? })",
      "- voxel.curves.sweepSpline({ points, radius, profile?: 'ridged_oval'|'circle', material, fitSubBlocks?: true, element? })",
      "- voxel.curves.decorateSpline({ points, spacing, element?, callback: ({ placeLocal }) => ... })",
      "- voxel.terrain.generate({ bounds, preset: 'river_valley'|'rolling_hills', amplitude?, erosionIterations?, seed? })",
      "- voxel.terrain.gradeFootprint({ bounds, blendRadius? }) -> { targetY }; voxel.terrain.heightAt(x, z)",
      "- voxel.flora.tree(pos, { species: 'cherry_blossom'|'oak', height?, seed? })",
      "- voxel.flora.buildPath(from, to, { width?: 1.6, addLanterns?: true })",
    );
  } else {
    lines.push(
      "STRICT CONSTRAINT (primitive_only regime): Do NOT use voxel.arch.*, voxel.sdf.*, voxel.curves.*, voxel.terrain.*, voxel.flora.*, or voxel.shade.*.",
    );
  }

  lines.push(
    "Keep scripts concise (<80 lines) using fill/drawBox/DSL helpers rather than repetitive per-block loops.",
  );

  if (agentMode === "tool_calling") {
    lines.push(
      "Use the provided tools to inspect the scene, apply builds/patches, verify with lint/slices if available, and call `finish` when satisfied.",
    );
  } else {
    lines.push(
      "Return ONLY a single fenced JSON object (no extra prose) matching:",
      'For normal / spatial_repair tasks: ```json\n{"mode":"replace"|"patch","script":"...js code..."}\n```',
      'For modular_edit tasks: ```json\n{"mode":"patch","modules":[{"id":"module_id","offset":[x,y,z],"script":"...js code..."}]}\n```',
    );
  }
  return lines.join("\n");
}

function buildInitialPrompt(
  task: ChiselBenchTask,
  env: ChiselEnv,
  feedback: FeedbackRegime,
): string {
  const parts: string[] = [
    `Task ID: ${task.id} (${task.track} / ${task.difficulty})`,
    `Goal: ${task.prompt}`,
  ];

  if (task.initialBlueprintPath) {
    parts.push(
      "",
      `An existing .schem/.litematic blueprint is preloaded (${env.getEntries().length} voxels). Apply \`mode: "patch"\` edits on top.`,
    );
  } else if (task.initialSceneScript) {
    parts.push(
      "",
      'Existing scene script (`mode: "patch"` applies on top):',
      "```js",
      task.initialSceneScript.trim(),
      "```",
    );
  }

  if (task.initialModules && task.initialModules.length > 0) {
    parts.push("", 'Existing modules (`mode: "patch"`, include ONLY modified modules):');
    for (const m of task.initialModules) {
      parts.push(
        `- Module \`${m.id}\` offset=[${(m.offset ?? [0, 0, 0]).join(",")}]:`,
        "```js",
        m.script.trim(),
        "```",
      );
    }
  }

  if (
    (task.track === "spatial_repair" || task.track === "modular_edit") &&
    feedback !== "single_shot"
  ) {
    const lintRes = env.step({ type: "inspect_lint" });
    if (lintRes.ok && lintRes.lint) {
      parts.push("", `Initial spatial lint: ${lintRes.lint.summary}`);
      if (lintRes.lint.floatingClusters.length > 0) {
        parts.push(`Floating clusters: ${JSON.stringify(lintRes.lint.floatingClusters.slice(0, 4))}`);
      }
      if (lintRes.lint.roofLeaks.length > 0) {
        parts.push(`Roof leaks: ${JSON.stringify(lintRes.lint.roofLeaks.slice(0, 6))}`);
      }
      if (lintRes.lint.doorIssues.length > 0) {
        parts.push(`Door issues: ${JSON.stringify(lintRes.lint.doorIssues.slice(0, 4))}`);
      }
      if (lintRes.lint.stairHeadroomIssues.length > 0) {
        parts.push(
          `Stair headroom issues: ${JSON.stringify(lintRes.lint.stairHeadroomIssues.slice(0, 4))}`,
        );
      }
    }
    if (feedback === "lint_slice2d") {
      const sliceRes = env.step({ type: "inspect_slice2d", axis: "y", coord: 1, maxGridSize: 28 });
      if (sliceRes.ok && sliceRes.sliceGrid) {
        parts.push("", "Initial 2D Floor Slice (Y=1):", "```text", sliceRes.sliceGrid, "```");
      }
    }
  }

  return parts.join("\n");
}

function buildFeedbackPrompt(
  evalRes: EvaluationRecord,
  env: ChiselEnv,
  feedback: FeedbackRegime,
): string {
  const lines = [
    `Previous attempt: executed=${evalRes.executed}, strictPass=${evalRes.strictPass}, composite=${evalRes.compositeScore}.`,
  ];

  if (!evalRes.executed) {
    lines.push(`Execution error: ${evalRes.executionError ?? "unknown"}`);
  } else {
    if (evalRes.lint && !evalRes.lint.passed) {
      lines.push(`Spatial lint FAILED: ${evalRes.lint.summary}`);
      if (evalRes.lint.floatingClusters.length > 0) {
        lines.push(`Floating clusters: ${JSON.stringify(evalRes.lint.floatingClusters.slice(0, 4))}`);
      }
      if (evalRes.lint.roofLeaks.length > 0) {
        lines.push(`Roof leaks: ${JSON.stringify(evalRes.lint.roofLeaks.slice(0, 6))}`);
      }
      if (evalRes.lint.doorIssues.length > 0) {
        lines.push(`Door issues: ${JSON.stringify(evalRes.lint.doorIssues.slice(0, 4))}`);
      }
      if (evalRes.lint.stairHeadroomIssues.length > 0) {
        lines.push(
          `Stair headroom issues: ${JSON.stringify(evalRes.lint.stairHeadroomIssues.slice(0, 4))}`,
        );
      }
    }
    const failed = evalRes.constraintChecks.filter((c) => !c.passed);
    if (failed.length > 0) {
      lines.push(
        `Failed constraints: ${failed.map((c) => `${c.name}(got ${c.actual}, need ${c.expected})`).join("; ")}`,
      );
    }
    if (evalRes.editLocality && !evalRes.editLocality.protectedChecksPassed) {
      lines.push(
        `Protected module isolation FAILED: ${evalRes.editLocality.protectedMismatches} voxel mismatch(es).`,
      );
    }
    if (feedback === "lint_slice2d") {
      const sliceRes = env.step({ type: "inspect_slice2d", axis: "y", coord: 1, maxGridSize: 28 });
      if (sliceRes.ok && sliceRes.sliceGrid) {
        lines.push("", "Current 2D Floor Slice (Y=1):", "```text", sliceRes.sliceGrid, "```");
      }
    }
  }

  lines.push("", "Fix all issues above and return the updated JSON object only.");
  return lines.join("\n");
}

function parseModelSubmission(
  task: ChiselBenchTask,
  model: string,
  rawText: string,
): ChiselBenchSubmission {
  const trimmed = rawText.trim();
  const jsonFence = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(trimmed);
  const candidate = jsonFence ? jsonFence[1]!.trim() : trimmed;
  const defaultMode =
    task.track === "spatial_repair" || task.track === "modular_edit" ? "patch" : "replace";

  try {
    const obj = JSON.parse(candidate) as {
      mode?: "replace" | "patch";
      script?: string;
      modules?: ModuleScriptInput[];
    };
    return {
      taskId: task.id,
      modelId: model,
      mode: obj.mode ?? defaultMode,
      ...(typeof obj.script === "string" ? { script: obj.script } : {}),
      ...(Array.isArray(obj.modules) ? { modules: obj.modules } : {}),
    };
  } catch {
    const jsFence = /```(?:js|javascript)?\s*\n([\s\S]*?)\n```/i.exec(trimmed);
    return {
      taskId: task.id,
      modelId: model,
      mode: defaultMode,
      script: jsFence ? jsFence[1]!.trim() : "",
    };
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function callChatCompletion(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: readonly ChatMessage[],
  maxTokens: number,
  tools: readonly OpenAiToolDefinition[] | undefined,
  retryCfg: {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly timeoutMs: number;
    readonly fetchImpl: typeof fetch;
  },
): Promise<{
  readonly content: string;
  readonly toolCalls: readonly ToolCallPayload[];
  readonly promptTokens: number;
  readonly completionTokens: number;
}> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= retryCfg.maxRetries; attempt++) {
    try {
      const resp = await retryCfg.fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          max_tokens: maxTokens,
          ...(tools && tools.length > 0 ? { tools } : {}),
        }),
        signal: AbortSignal.timeout(retryCfg.timeoutMs),
      });

      if (!resp.ok) {
        const bodyText = (await resp.text()).slice(0, 300);
        const err = new Error(`LLM API error (${resp.status}): ${bodyText}`);
        if (isRetryableStatus(resp.status) && attempt < retryCfg.maxRetries) {
          lastError = err;
          await sleep(retryCfg.baseDelayMs * Math.pow(2, attempt));
          continue;
        }
        throw err;
      }

      const data = (await resp.json()) as ChatCompletionResponse;
      const msg = data.choices?.[0]?.message;
      return {
        content: msg?.content ?? "",
        toolCalls: msg?.tool_calls ?? [],
        promptTokens: data.usage?.prompt_tokens ?? 0,
        completionTokens: data.usage?.completion_tokens ?? 0,
      };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      lastError = error;
      const nonRetryableClientErr =
        /LLM API error \(4\d\d\)/.test(error.message) &&
        !error.message.includes("(408)") &&
        !error.message.includes("(429)");
      if (attempt < retryCfg.maxRetries && !nonRetryableClientErr) {
        await sleep(retryCfg.baseDelayMs * Math.pow(2, attempt));
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error("LLM API request failed after retries.");
}

/**
 * Bounded async concurrency pool (like SWE-bench `--max_workers`).
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.floor(concurrency));
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!, idx);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runWorker()));
  return results;
}

async function runSingleTaskToolCalling(
  task: ChiselBenchTask,
  sampleId: number,
  options: OpenAiRunnerOptions,
  systemPrompt: string,
  retryCfg: { readonly maxRetries: number; readonly baseDelayMs: number; readonly timeoutMs: number; readonly fetchImpl: typeof fetch },
): Promise<{ readonly prediction: PredictionRecord; readonly trajectory: TrajectoryStep[] }> {
  const startTime = Date.now();
  const env = new ChiselEnv({ regime: options.regime, feedback: options.feedback });
  env.reset(task);

  const tools = getEnvToolDefinitions(options.regime, options.feedback);
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: buildInitialPrompt(task, env, options.feedback) },
  ];

  const trajectory: TrajectoryStep[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let turnsUsed = 0;
  let stepCounter = 0;

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    turnsUsed = turn;
    const reply = await callChatCompletion(
      options.baseUrl,
      options.apiKey,
      options.model,
      messages,
      options.maxTokens,
      tools,
      retryCfg,
    );
    promptTokens += reply.promptTokens;
    completionTokens += reply.completionTokens;

    if (reply.toolCalls.length === 0) {
      const parsed = parseModelSubmission(task, options.model, reply.content);
      if (parsed.script || parsed.modules) {
        env.applySubmission(parsed);
      }
      break;
    }

    messages.push({
      role: "assistant",
      content: reply.content || null,
      tool_calls: reply.toolCalls,
    });

    let finished = false;
    const turnsRemaining = options.maxTurns - turn;
    const budgetNote =
      turnsRemaining === 1
        ? `\n[Budget: Turn ${turn}/${options.maxTurns} — 1 turn left. Apply your build/patch via voxel_execute or voxel_module_upsert now and call finish.]`
        : turnsRemaining > 1
          ? `\n[Budget: Turn ${turn}/${options.maxTurns} (${turnsRemaining} turns remaining)]`
          : "";

    for (let i = 0; i < reply.toolCalls.length; i++) {
      const tc = reply.toolCalls[i]!;
      stepCounter++;
      const { step, result } = dispatchEnvToolCall(
        env,
        stepCounter,
        tc.function.name,
        tc.function.arguments,
      );
      trajectory.push(step);

      const isLastCallInTurn = i === reply.toolCalls.length - 1;
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: isLastCallInTurn && !result.done ? `${step.observation}${budgetNote}` : step.observation,
      });

      if (result.done) finished = true;
    }

    if (finished) break;
  }

  // Export exact surviving post-undo mutating action stack for 100% lossless offline replay
  const exportedSubmission = env.exportSubmission(options.model);
  const envStats = env.getStats();
  const evalRec = envStats.revision > 0 ? env.evaluate() : undefined;
  console.error(
    evalRec
      ? `[${task.id}#${sampleId}] tool_calling turns=${turnsUsed} steps=${stepCounter} pass=${evalRec.strictPass} score=${evalRec.compositeScore} (${promptTokens}in/${completionTokens}out)`
      : `[${task.id}#${sampleId}] tool_calling turns=${turnsUsed} steps=${stepCounter} executed=false (0 mutations, ${promptTokens}in/${completionTokens}out)`,
  );

  return {
    trajectory,
    prediction: {
      instance_id: task.id,
      sample_id: sampleId,
      task_hash: task.contentHash,
      model: options.model,
      regime: options.regime,
      feedback: options.feedback,
      status: envStats.revision > 0 ? "completed" : "error",
      turns_used: turnsUsed,
      inspect_calls: envStats.inspectCalls,
      undo_calls: envStats.undoCalls,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      latency_ms: Date.now() - startTime,
      submission: exportedSubmission,
    },
  };
}

async function runSingleTaskJsonLoop(
  task: ChiselBenchTask,
  sampleId: number,
  options: OpenAiRunnerOptions,
  systemPrompt: string,
  retryCfg: { readonly maxRetries: number; readonly baseDelayMs: number; readonly timeoutMs: number; readonly fetchImpl: typeof fetch },
): Promise<PredictionRecord> {
  const startTime = Date.now();
  const env = new ChiselEnv({ regime: options.regime, feedback: options.feedback });
  env.reset(task);

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: buildInitialPrompt(task, env, options.feedback) },
  ];

  let promptTokens = 0;
  let completionTokens = 0;
  let turnsUsed = 0;
  let bestSubmission: ChiselBenchSubmission | undefined;
  let bestEval: EvaluationRecord | undefined;
  const attempts: NonNullable<PredictionRecord["attempts"]>[number][] = [];

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    turnsUsed = turn;
    const reply = await callChatCompletion(
      options.baseUrl,
      options.apiKey,
      options.model,
      messages,
      options.maxTokens,
      undefined,
      retryCfg,
    );
    promptTokens += reply.promptTokens;
    completionTokens += reply.completionTokens;

    const submission = parseModelSubmission(task, options.model, reply.content);
    env.reset(task);
    const stepRes = env.applySubmission(submission);
    const evalRes = stepRes.ok
      ? env.evaluate()
      : ChiselEnv.evaluateSubmission(task, submission, { regime: options.regime });

    attempts.push({
      turn,
      executed: evalRes.executed,
      strictPass: evalRes.strictPass,
      compositeScore: evalRes.compositeScore,
      submission,
    });

    if (!bestEval || evalRes.compositeScore >= bestEval.compositeScore) {
      bestEval = evalRes;
      bestSubmission = submission;
    }

    console.error(
      `[${task.id}#${sampleId}] turn ${turn}/${options.maxTurns} -> exec=${evalRes.executed} pass=${evalRes.strictPass} score=${evalRes.compositeScore} (${reply.promptTokens}in/${reply.completionTokens}out)`,
    );

    if (evalRes.strictPass || turn >= options.maxTurns) break;

    messages.push({ role: "assistant", content: reply.content });
    messages.push({ role: "user", content: buildFeedbackPrompt(evalRes, env, options.feedback) });
  }

  const envStats = env.getStats();
  return {
    instance_id: task.id,
    sample_id: sampleId,
    task_hash: task.contentHash,
    model: options.model,
    regime: options.regime,
    feedback: options.feedback,
    status: bestSubmission ? "completed" : "error",
    turns_used: turnsUsed,
    inspect_calls: envStats.inspectCalls,
    undo_calls: envStats.undoCalls,
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    latency_ms: Date.now() - startTime,
    submission: bestSubmission ?? { taskId: task.id, modelId: options.model, script: "" },
    attempts,
  };
}

function predictionKey(instanceId: string, sampleId: number): string {
  return `${instanceId}#${sampleId}`;
}

export async function runOpenAiAgentBenchmark(options: OpenAiRunnerOptions): Promise<{
  readonly predictionsPath: string;
  readonly evaluationsPath: string;
  readonly markdown: string;
}> {
  const predictionsPath = path.join(options.runDir, "predictions.jsonl");
  const evaluationsPath = path.join(options.runDir, "evaluations.jsonl");
  const nSamples = Math.max(1, Math.floor(options.nSamples ?? 1));

  const completed = new Map<string, PredictionRecord>();
  if (options.resume) {
    for (const row of readJsonl<PredictionRecord>(predictionsPath)) {
      if (row.status === "completed") {
        completed.set(predictionKey(row.instance_id, row.sample_id ?? 0), row);
      }
    }
  }

  const fingerprint = captureReproducibilityFingerprint(options.datasetManifestHash);
  writeRunManifest(options.runDir, {
    benchmarkName: "ChiselBench",
    benchmarkVersion: "1.0.0",
    model: options.model,
    agentMode: options.agentMode,
    regime: options.regime,
    feedback: options.feedback,
    maxTurns: options.maxTurns,
    maxTokens: options.maxTokens,
    nSamples,
    concurrency: options.concurrency ?? 1,
    taskCount: options.tasks.length,
    fingerprint,
    startedAt: new Date().toISOString(),
  });

  const systemPrompt = buildSystemPrompt(options.regime, options.agentMode);
  const retryCfg = {
    maxRetries: options.maxRetries ?? 3,
    baseDelayMs: options.retryBaseDelayMs ?? 400,
    timeoutMs: options.requestTimeoutMs ?? 60_000,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  // Expand (task, sampleId) work units
  const workItems: Array<{ readonly task: ChiselBenchTask; readonly sampleId: number }> = [];
  for (const task of options.tasks) {
    for (let s = 0; s < nSamples; s++) {
      workItems.push({ task, sampleId: s });
    }
  }

  const allPredictions = await runWithConcurrency(
    workItems,
    options.concurrency ?? 1,
    async ({ task, sampleId }) => {
      const key = predictionKey(task.id, sampleId);
      const existing = completed.get(key);
      if (existing && existing.task_hash === task.contentHash) {
        console.error(`[${key}] resumed from predictions.jsonl`);
        return existing;
      }

      try {
        if (options.agentMode === "tool_calling") {
          const { prediction, trajectory } = await runSingleTaskToolCalling(
            task,
            sampleId,
            options,
            systemPrompt,
            retryCfg,
          );
          const trajFile = nSamples > 1 ? `${task.id}__s${sampleId}.jsonl` : `${task.id}.jsonl`;
          writeJsonl(path.join(options.runDir, "trajectories", trajFile), trajectory);
          appendJsonl(predictionsPath, prediction);
          return prediction;
        }

        const prediction = await runSingleTaskJsonLoop(
          task,
          sampleId,
          options,
          systemPrompt,
          retryCfg,
        );
        appendJsonl(predictionsPath, prediction);
        return prediction;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[${key}] ERROR (isolated): ${msg}`);
        const errPred: PredictionRecord = {
          instance_id: task.id,
          sample_id: sampleId,
          task_hash: task.contentHash,
          model: options.model,
          regime: options.regime,
          feedback: options.feedback,
          status: "error",
          error: msg,
          turns_used: 0,
          inspect_calls: 0,
          undo_calls: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: 0,
          submission: { taskId: task.id, modelId: options.model, script: "" },
        };
        appendJsonl(predictionsPath, errPred);
        return errPred;
      }
    },
  );

  // Compact append-only crash-safe log into a clean deduplicated predictions.jsonl
  writeJsonl(predictionsPath, allPredictions);

  // Offline deterministic scoring phase (completely decoupled from inference!)
  const evaluations: EvaluationRecord[] = [];
  const taskById = new Map(options.tasks.map((t) => [t.id, t]));
  const validPreds = allPredictions.filter((p) => taskById.has(p.instance_id));
  const rawEvals = options.isolatedEval
    ? await evaluateBatchIsolated(
        validPreds.map((p) => ({ task: taskById.get(p.instance_id)!, submission: p.submission })),
        {
          regime: options.regime,
          keepFinalEntries: Boolean(options.exportArtifacts),
          ...(options.concurrency ? { concurrency: options.concurrency } : {}),
        },
      )
    : validPreds.map((p) =>
        ChiselEnv.evaluateSubmission(taskById.get(p.instance_id)!, p.submission, {
          regime: options.regime,
          keepFinalEntries: Boolean(options.exportArtifacts),
        }),
      );

  for (let i = 0; i < validPreds.length; i++) {
    const pred = validPreds[i]!;
    const evalRec: EvaluationRecord = { ...rawEvals[i]!, sample_id: pred.sample_id ?? 0 };
    if (options.exportArtifacts && evalRec.finalEntries) {
      const artId = nSamples > 1 ? `${pred.instance_id}__s${pred.sample_id ?? 0}` : pred.instance_id;
      writeEvaluationArtifacts(options.runDir, artId, evalRec.finalEntries);
    }
    evaluations.push(stripEntriesForStorage(evalRec));
  }

  writeJsonl(evaluationsPath, evaluations);
  const label = `${options.model} (${options.agentMode}, ${options.regime}, ${options.feedback}, T<=${options.maxTurns}${nSamples > 1 ? `, n=${nSamples}` : ""})`;
  const summary = summarizeEvaluations(evaluations, { label, regime: options.regime });
  const stats = computeExtendedStats(evaluations, allPredictions);
  const markdown = formatSummaryMarkdown(summary, evaluations);
  writeRunSummary(options.runDir, summary, markdown);
  fs.writeFileSync(
    path.join(options.runDir, "stats.json"),
    `${JSON.stringify(stats, null, 2)}\n`,
    "utf8",
  );

  return { predictionsPath, evaluationsPath, markdown };
}
