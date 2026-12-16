import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  buildDatasetManifest,
  exportDatasetJsonl,
  loadDatasetTasks,
  verifyDatasetManifest,
} from "./src/dataset/loader.ts";
import { validateDataset } from "./src/dataset/validator.ts";
import { ChiselEnv } from "./src/env/chisel-env.ts";
import { evaluateBatchIsolated, evaluateSubmissionIsolated } from "./src/env/isolated-eval.ts";
import { dispatchEnvToolCall, getEnvToolDefinitions, type TrajectoryStep } from "./src/env/tool-protocol.ts";
import { summarizeEvaluations, validateToolRegime } from "./src/evaluators/index.ts";
import { computeSpatialSimilarity } from "./src/evaluators/spatial-similarity.ts";
import { analyzeRunTrajectories } from "./src/evaluators/trajectory-analytics.ts";
import { exportLeaderboardLatex, exportTrackBreakdownLatex } from "./src/evaluators/latex-export.ts";
import { renderArchitecturalBlueprintSvg } from "./src/io/render-ortho.ts";
import { renderMultiViewPng } from "./src/io/render-png.ts";
import { evaluateGeometricRichness } from "./src/evaluators/geometric-richness.ts";
import { judgePairwiseRunsWithVlm, judgeSingleRunWithVlm } from "./src/evaluators/vlm-judge.ts";
import {
  captureReproducibilityFingerprint,
  compareRuns,
  computeExtendedStats,
  estimatePassAtK,
  estimateTokenCostUsd,
  formatComparisonMarkdown,
  formatLeaderboardMarkdown,
  mcnemarExactPValue,
  wilson95IntervalPercent,
} from "./src/evaluators/stats.ts";
import { appendJsonl, loadCompletedPredictions, readJsonl } from "./src/io/run-store.ts";
import { synthesizeRepairTaskFromEntries } from "./src/pipeline/fault-injector.ts";
import { runOpenAiAgentBenchmark, runWithConcurrency } from "./src/runners/openai-runner.ts";
import { runExperimentMatrix } from "./src/runners/matrix-runner.ts";
import { ReferenceGoldAdapter, runAgentBenchmark } from "./src/agents/runner.ts";
import type { BenchmarkTrack, EvaluationRecord, PredictionRecord } from "./src/schema/types.ts";
import {
  auditPredictionsRows,
  validatePredictionRecord,
  validateTaskManifestSchema,
} from "./src/schema/validate.ts";

describe("ChiselBench v1.0 engineering core", () => {
  const tasks = loadDatasetTasks();

  test("data-driven loader hydrates all 32 symmetric tasks (16 dev + 16 test, 4/track/split) with deterministic hashes", () => {
    expect(tasks.length).toBe(32);
    const devTasks = tasks.filter((t) => t.split === "dev");
    const testTasks = tasks.filter((t) => t.split === "test");
    expect(devTasks.length).toBe(16);
    expect(testTasks.length).toBe(16);
    const tracks: readonly BenchmarkTrack[] = [
      "arch_gen",
      "spatial_repair",
      "modular_edit",
      "organic_sculpt",
    ];
    for (const tr of tracks) {
      expect(devTasks.filter((t) => t.track === tr).length).toBe(4);
      expect(testTasks.filter((t) => t.track === tr).length).toBe(4);
    }
    const schemTasks = tasks.filter(
      (t) => Boolean(t.initialBlueprintPath) && fs.existsSync(t.initialBlueprintPath!),
    );
    expect(schemTasks.length).toBe(4);
    const hashes = new Set(tasks.map((t) => t.contentHash));
    expect(hashes.size).toBe(32);
  });

  test("dataset quality audit & SHA-256 manifest verification pass across all 32 tasks", () => {
    const audit = validateDataset(tasks);
    expect(audit.errors).toEqual([]);
    expect(audit.passed).toBe(true);
    expect(audit.checkedTasks).toBe(32);

    const manifestCheck = verifyDatasetManifest();
    expect(manifestCheck.errors).toEqual([]);
    expect(manifestCheck.passed).toBe(true);
    expect(manifestCheck.checkedTasks).toBe(32);
  });

  test("verifyDatasetManifest detects silent task tampering (SHA-256 drift)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-tamper-test-"));
    try {
      const srcTaskDir = path.resolve(
        path.dirname(new URL(import.meta.url).pathname),
        "dataset/tasks/arch_gen/arch-01-cottage",
      );
      const dstTaskDir = path.join(tmpDir, "tasks/arch_gen/arch-01-cottage");
      fs.cpSync(srcTaskDir, dstTaskDir, { recursive: true });
      const manifest = buildDatasetManifest(tmpDir, "1.0.0");
      fs.writeFileSync(path.join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 2));

      expect(verifyDatasetManifest(tmpDir).passed).toBe(true);

      const taskJsonPath = path.join(dstTaskDir, "task.json");
      const raw = JSON.parse(fs.readFileSync(taskJsonPath, "utf8")) as Record<string, unknown>;
      raw.prompt = `${String(raw.prompt)} (tampered)`;
      fs.writeFileSync(taskJsonPath, JSON.stringify(raw, null, 2));

      const tampered = verifyDatasetManifest(tmpDir);
      expect(tampered.passed).toBe(false);
      expect(tampered.errors.some((e) => e.includes("hash drift"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("runtime schema validator rejects malformed task.json and predictions.jsonl records", () => {
    const badTask = validateTaskManifestSchema(
      {
        id: "bad-task",
        title: "Missing track & constraints",
        track: "invalid_track",
        difficulty: "easy",
        split: "dev",
        prompt: "hi",
        reference: { mode: "replace" },
      },
      "bad/task.json",
    );
    expect(badTask.valid).toBe(false);
    expect(badTask.errors.length).toBeGreaterThanOrEqual(3);

    const badPred = validatePredictionRecord(
      {
        instance_id: "",
        model: "",
        submission: "not-an-object",
      },
      0,
    );
    expect(badPred.valid).toBe(false);
    expect(badPred.errors.length).toBeGreaterThanOrEqual(3);
  });

  test("ChiselEnv supports interactive reset -> step -> inspect -> undo -> exportSubmission -> lossless replay", () => {
    const editTask = tasks.find((t) => t.id === "edit-01-modular-roof-swap")!;
    const env = new ChiselEnv({ regime: "full_dsl", feedback: "lint_slice2d" });

    const init = env.reset(editTask);
    expect(init.ok).toBe(true);
    expect(init.voxelCount).toBeGreaterThan(200);

    const readRes = env.step({ type: "module_read", moduleId: "roof" });
    expect(readRes.ok).toBe(true);
    expect(readRes.moduleScript).toContain("stone_brick_slab");

    const bad = env.step({
      type: "execute",
      mode: "replace",
      script: 'voxel.placeBlock([0,0,0], "stone");',
    });
    expect(bad.ok).toBe(true);
    expect(bad.voxelCount).toBe(1);

    const undone = env.step({ type: "undo", steps: 1 });
    expect(undone.ok).toBe(true);
    expect(undone.voxelCount).toBe(init.voxelCount);

    const refMod = editTask.referenceSubmission.modules![0]!;
    const upsert = env.step({ type: "module_upsert", module: refMod });
    expect(upsert.ok).toBe(true);

    const lintStep = env.step({ type: "inspect_lint" });
    expect(lintStep.ok).toBe(true);
    expect(lintStep.lint?.passed).toBe(true);

    const sliceStep = env.step({ type: "inspect_slice2d", axis: "y", coord: 1 });
    expect(sliceStep.ok).toBe(true);
    expect(sliceStep.sliceGrid).toContain("D");

    const liveEval = env.evaluate();
    expect(liveEval.strictPass).toBe(true);
    expect(liveEval.compositeScore).toBe(100);
    expect(env.getStats().inspectCalls).toBe(2);
    expect(env.getStats().undoCalls).toBe(1);

    const exported = env.exportSubmission("test-agent");
    const offlineEval = ChiselEnv.evaluateSubmission(editTask, exported, { regime: "full_dsl" });
    expect(offlineEval.strictPass).toBe(liveEval.strictPass);
    expect(offlineEval.voxelCount).toBe(liveEval.voxelCount);
    expect(offlineEval.compositeScore).toBe(liveEval.compositeScore);
  });

  test("ChiselEnv enforces primitive_only regime (incl. bracket/destructuring bypasses) and single_shot isolation", () => {
    expect(() =>
      validateToolRegime(
        'voxel.arch.roof({ bounds: [[0,5,0],[8,5,8]], material: "stone" });',
        "primitive_only",
      ),
    ).toThrow(/forbids high-level DSL/);
    expect(() =>
      validateToolRegime('voxel["arch"].roof({});', "primitive_only"),
    ).toThrow(/forbids high-level DSL/);
    expect(() =>
      validateToolRegime("const { curves } = voxel;", "primitive_only"),
    ).toThrow(/forbids high-level DSL/);
    expect(() =>
      validateToolRegime('// Do not use voxel.arch.roof\nvoxel.placeBlock([0,0,0],"stone");', "primitive_only"),
    ).not.toThrow();

    for (const rt of tasks.filter((t) => t.track === "spatial_repair")) {
      const rec = ChiselEnv.evaluateSubmission(rt, rt.referenceSubmission, {
        regime: "primitive_only",
      });
      expect(rec.strictPass).toBe(true);
      expect(rec.compositeScore).toBe(100);
    }

    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const env = new ChiselEnv({ regime: "primitive_only", feedback: "single_shot" });
    env.reset(cottage);

    expect(env.step({ type: "inspect_lint" }).ok).toBe(false);
    const blockedDsl = env.step({
      type: "execute",
      script: 'voxel.arch.roof({ bounds: [[0,5,0],[8,5,8]], material: "stone" });',
    });
    expect(blockedDsl.ok).toBe(false);
    expect(blockedDsl.error).toContain("forbids high-level DSL");
  });

  test("deterministic evaluation reproducibility: two full 32-task passes yield bit-for-bit identical scores", () => {
    const pass1 = tasks.map((t) =>
      ChiselEnv.evaluateSubmission(t, t.referenceSubmission, { regime: "full_dsl" }),
    );
    const pass2 = tasks.map((t) =>
      ChiselEnv.evaluateSubmission(t, t.referenceSubmission, { regime: "full_dsl" }),
    );
    for (let i = 0; i < tasks.length; i++) {
      expect(pass1[i]!.voxelCount).toBe(pass2[i]!.voxelCount);
      expect(pass1[i]!.compositeScore).toBe(pass2[i]!.compositeScore);
      expect(pass1[i]!.tsiScore).toBe(pass2[i]!.tsiScore);
      expect(pass1[i]!.fcsScore).toBe(pass2[i]!.fcsScore);
      expect(pass1[i]!.elpScore).toBe(pass2[i]!.elpScore);
      expect(pass1[i]!.strictPass).toBe(pass2[i]!.strictPass);
    }
  });

  test("isolated worker evaluation scores valid gold task AND survives infinite-loop timeout cleanly", async () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;

    const goldRec = await evaluateSubmissionIsolated(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      wallTimeoutMs: 10_000,
    });
    expect(goldRec.executed).toBe(true);
    expect(goldRec.strictPass).toBe(true);
    expect(goldRec.compositeScore).toBe(100);

    const loopRec = await evaluateSubmissionIsolated(
      cottage,
      { taskId: cottage.id, mode: "replace", script: "while (true) {}" },
      { regime: "full_dsl", timeoutMs: 250, wallTimeoutMs: 1500 },
    );
    expect(loopRec.executed).toBe(false);
    expect(loopRec.strictPass).toBe(false);
    expect(loopRec.failureTags).toContain("execution_error");
  });

  test("native OpenAI/MCP tool-calling protocol gates tools by feedback regime and logs trajectory steps", () => {
    const singleShotTools = getEnvToolDefinitions("full_dsl", "single_shot");
    expect(singleShotTools.map((t) => t.function.name)).not.toContain("voxel_inspect_lint");
    expect(singleShotTools.map((t) => t.function.name)).not.toContain("voxel_inspect_slice2d");

    const fullTools = getEnvToolDefinitions("full_dsl", "lint_slice2d");
    const names = fullTools.map((t) => t.function.name);
    expect(names).toContain("voxel_execute");
    expect(names).toContain("voxel_inspect_lint");
    expect(names).toContain("voxel_inspect_slice2d");
    expect(names).toContain("voxel_module_read");
    expect(names).toContain("voxel_module_upsert");
    expect(names).toContain("finish");

    const repairTask = tasks.find((t) => t.id === "repair-03-schem-cottage-leak")!;
    const env = new ChiselEnv({ regime: "full_dsl", feedback: "lint_slice2d" });
    env.reset(repairTask);

    const badArgs = dispatchEnvToolCall(env, 1, "voxel_execute", "{not-json");
    expect(badArgs.step.ok).toBe(false);
    expect(badArgs.step.done).toBe(false);

    const lintCall = dispatchEnvToolCall(env, 2, "voxel_inspect_lint", "{}");
    expect(lintCall.step.ok).toBe(true);
    expect(lintCall.result.lint?.passed).toBe(false);

    const patchCall = dispatchEnvToolCall(
      env,
      3,
      "voxel_execute",
      JSON.stringify({ mode: "patch", script: repairTask.referenceSubmission.script }),
    );
    expect(patchCall.step.ok).toBe(true);

    const finishCall = dispatchEnvToolCall(
      env,
      4,
      "finish",
      JSON.stringify({ summary: "Repaired roof leak and floating debris." }),
    );
    expect(finishCall.step.done).toBe(true);
    expect(env.evaluate().strictPass).toBe(true);
  });

  test("E2E OpenAI runner with mock fetch transport: 429 retry, multi-step patch+undo replay parity, error isolation & --resume", async () => {
    const repairTask = tasks.find((t) => t.id === "repair-03-schem-cottage-leak")!;
    const cottageTask = tasks.find((t) => t.id === "arch-01-cottage")!;
    const repairLines = repairTask.referenceSubmission.script!.trim().split("\n");
    const mid = Math.max(1, Math.floor(repairLines.length / 2));
    const patchPart1 = repairLines.slice(0, mid).join("\n");
    const patchPart2 = repairLines.slice(mid).join("\n");

    let hit429Once = false;
    let cottageFailPhase = true;
    let repairCallCount = 0;
    let cottageCallCount = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content?: string | null }>;
      };
      const userInit = payload.messages.find((m) => m.role === "user")?.content ?? "";

      if (!hit429Once) {
        hit429Once = true;
        return new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (userInit.includes(repairTask.id)) {
        repairCallCount++;
        if (repairCallCount === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: "tc1",
                        type: "function",
                        function: {
                          name: "voxel_execute",
                          arguments: JSON.stringify({ mode: "patch", script: patchPart1 }),
                        },
                      },
                      {
                        id: "tc2",
                        type: "function",
                        function: {
                          name: "voxel_execute",
                          arguments: JSON.stringify({
                            mode: "replace",
                            script: 'voxel.placeBlock([0,0,0],"stone");',
                          }),
                        },
                      },
                      {
                        id: "tc3",
                        type: "function",
                        function: { name: "voxel_undo", arguments: JSON.stringify({ steps: 1 }) },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 200, completion_tokens: 60 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "tc4",
                      type: "function",
                      function: {
                        name: "voxel_execute",
                        arguments: JSON.stringify({ mode: "patch", script: patchPart2 }),
                      },
                    },
                    {
                      id: "tc5",
                      type: "function",
                      function: { name: "finish", arguments: JSON.stringify({ summary: "done" }) },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 250, completion_tokens: 50 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      cottageCallCount++;
      if (cottageFailPhase) {
        return new Response(JSON.stringify({ error: "simulated_bad_request" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "tc6",
                    type: "function",
                    function: {
                      name: "voxel_execute",
                      arguments: JSON.stringify({
                        mode: "replace",
                        script: cottageTask.referenceSubmission.script,
                      }),
                    },
                  },
                  {
                    id: "tc7",
                    type: "function",
                    function: { name: "finish", arguments: "{}" },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 180, completion_tokens: 90 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const tmpRunDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-e2e-run-"));

    try {
      const run1 = await runOpenAiAgentBenchmark({
        tasks: [repairTask, cottageTask],
        datasetManifestHash: "test-hash",
        runDir: tmpRunDir,
        apiKey: "mock-key",
        baseUrl: "mock-local/v1",
        model: "deepseek-chat",
        agentMode: "tool_calling",
        regime: "full_dsl",
        feedback: "lint_slice2d",
        maxTurns: 4,
        maxTokens: 1024,
        concurrency: 1,
        maxRetries: 2,
        retryBaseDelayMs: 10,
        fetchImpl: mockFetch,
      });

      expect(hit429Once).toBe(true);
      expect(fs.existsSync(path.join(tmpRunDir, "stats.json"))).toBe(true);
      expect(
        fs.existsSync(path.join(tmpRunDir, "trajectories", `${repairTask.id}.jsonl`)),
      ).toBe(true);

      const evals1 = readJsonl<EvaluationRecord>(run1.evaluationsPath);
      const repairEval1 = evals1.find((e) => e.instance_id === repairTask.id)!;
      const cottageEval1 = evals1.find((e) => e.instance_id === cottageTask.id)!;
      expect(repairEval1.strictPass).toBe(true);
      expect(repairEval1.compositeScore).toBe(100);
      expect(cottageEval1.strictPass).toBe(false);

      cottageFailPhase = false;
      const prevRepairCalls = repairCallCount;
      const run2 = await runOpenAiAgentBenchmark({
        tasks: [repairTask, cottageTask],
        datasetManifestHash: "test-hash",
        runDir: tmpRunDir,
        apiKey: "mock-key",
        baseUrl: "mock-local/v1",
        model: "deepseek-chat",
        agentMode: "tool_calling",
        regime: "full_dsl",
        feedback: "lint_slice2d",
        maxTurns: 4,
        maxTokens: 1024,
        concurrency: 2,
        resume: true,
        maxRetries: 2,
        retryBaseDelayMs: 10,
        fetchImpl: mockFetch,
      });

      expect(repairCallCount).toBe(prevRepairCalls);
      expect(cottageCallCount).toBe(2);
      const evals2 = readJsonl<EvaluationRecord>(run2.evaluationsPath);
      expect(evals2.every((e) => e.strictPass)).toBe(true);
      // Verify --resume compacted predictions.jsonl with zero duplicate rows
      const auditResumed = auditPredictionsRows(readJsonl<unknown>(run2.predictionsPath), [
        repairTask,
        cottageTask,
      ]);
      expect(auditResumed.errors).toEqual([]);
      expect(auditResumed.passed).toBe(true);
    } finally {
      fs.rmSync(tmpRunDir, { recursive: true, force: true });
    }
  });

  test("anti-gaming edit locality verifier penalizes destructive rewrite to ELP=0", () => {
    const task = tasks.find((t) => t.id === "edit-01-modular-roof-swap")!;
    const rec = ChiselEnv.evaluateSubmission(task, {
      taskId: task.id,
      mode: "replace",
      script: 'voxel.setElementName("roof"); voxel.fill([0,0,0],[5,0,5],"dark_prismarine");',
    });
    expect(rec.executed).toBe(true);
    expect(rec.editLocality?.protectedChecksPassed).toBe(false);
    expect(rec.failureTags).toContain("protected_module_modified");
    expect(rec.elpScore).toBeLessThan(10);
    expect(rec.strictPass).toBe(false);
  });

  test("fault-injector pipeline synthesizes a valid .schem task that passes full dataset audit", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const cleanEval = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-synth-test-"));
    try {
      const synthDir = path.join(tmpDir, "tasks", "spatial_repair", "synth-test-01");
      synthesizeRepairTaskFromEntries(cleanEval.finalEntries!, {
        id: "synth-test-01",
        title: "Synthetic Round-Trip Test",
        difficulty: "medium",
        split: "test",
        faults: ["floating_cluster", "roof_leak", "door_obstruction"],
        seed: 777,
        outputTaskDir: synthDir,
      });

      const loaded = loadDatasetTasks({ datasetDir: tmpDir });
      expect(loaded.length).toBe(1);
      expect(
        Boolean(loaded[0]!.initialBlueprintPath) && fs.existsSync(loaded[0]!.initialBlueprintPath!),
      ).toBe(true);

      const audit = validateDataset(loaded);
      expect(audit.errors).toEqual([]);
      expect(audit.passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("exportDatasetJsonl emits HuggingFace-compatible JSONL with base64 .schem payloads", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-export-test-"));
    try {
      const outPath = path.join(tmpDir, "instances.jsonl");
      const res = exportDatasetJsonl(undefined, outPath);
      expect(res.count).toBe(32);
      const rows = readJsonl<{
        instance_id: string;
        split: string;
        initial_blueprint_base64: string | null;
      }>(outPath);
      expect(rows.length).toBe(32);
      const schemRows = rows.filter((r) => r.initial_blueprint_base64 !== null);
      expect(schemRows.length).toBe(4);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("pluggable ChiselAgentAdapter runner + pre-flight predictions audit work end-to-end", async () => {
    const subset = tasks.slice(0, 3);
    const tmpRunDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-adapter-test-"));
    try {
      const res = await runAgentBenchmark(ReferenceGoldAdapter, {
        tasks: subset,
        datasetManifestHash: "manifest-hash",
        runDir: tmpRunDir,
        regime: "full_dsl",
        feedback: "lint_slice2d",
        concurrency: 2,
      });
      const evals = readJsonl<EvaluationRecord>(res.evaluationsPath);
      expect(evals.length).toBe(3);
      expect(evals.every((e) => e.strictPass && e.compositeScore === 100)).toBe(true);

      const rawPreds = readJsonl<unknown>(res.predictionsPath);
      expect(auditPredictionsRows(rawPreds, subset).passed).toBe(true);

      const badAudit = auditPredictionsRows([rawPreds[0], rawPreds[0]], subset);
      expect(badAudit.passed).toBe(false);
      expect(badAudit.errors.some((e) => e.includes("duplicate"))).toBe(true);
      expect(badAudit.errors.some((e) => e.includes("Missing prediction"))).toBe(true);
    } finally {
      fs.rmSync(tmpRunDir, { recursive: true, force: true });
    }
  });

  test("bounded concurrency worker pool preserves ordering and respects maxConcurrency", async () => {
    let active = 0;
    let peak = 0;
    const items = [1, 2, 3, 4, 5, 6];
    const results = await runWithConcurrency(items, 2, async (x) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return x * 10;
    });
    expect(results).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  test("statistical rigor: unbiased pass@k, Wilson 95% CI, cost, paired compareRuns (McNemar) & leaderboard", () => {
    expect(estimatePassAtK(5, 2, 1)).toBeCloseTo(0.4, 6);
    expect(estimatePassAtK(5, 2, 2)).toBeCloseTo(0.7, 6);
    expect(estimatePassAtK(5, 2, 4)).toBe(1);
    expect(estimateTokenCostUsd("deepseek-chat", 1_000_000, 1_000_000)).toBeCloseTo(1.37, 4);
    expect(mcnemarExactPValue(6, 0)).toBeCloseTo(0.0313, 3);

    const ci = wilson95IntervalPercent(8, 10);
    expect(ci[0]).toBeGreaterThan(45);
    expect(ci[1]).toBeLessThan(96);
    expect(wilson95IntervalPercent(0, 0)).toEqual([0, 0]);

    const goldRecords = tasks.map((t) =>
      ChiselEnv.evaluateSubmission(t, t.referenceSubmission, { regime: "full_dsl" }),
    );
    const naiveRecords = tasks.map((t) =>
      ChiselEnv.evaluateSubmission(
        t,
        { taskId: t.id, mode: "replace", script: 'voxel.drawBox([0,0,0],[4,4,4],"stone",true);' },
        { regime: "full_dsl" },
      ),
    );

    const cmp = compareRuns("naive", naiveRecords, "gold", goldRecords);
    expect(cmp.sharedTasks).toBe(32);
    expect(cmp.gained.length).toBe(32);
    expect(cmp.regressed.length).toBe(0);
    expect(cmp.mcnemarPValue).toBeLessThan(0.01);
    expect(formatComparisonMarkdown(cmp)).toContain("Gained (FAIL → PASS)");

    const summary = summarizeEvaluations(goldRecords, { label: "gold-ref", regime: "full_dsl" });
    expect(summary.benchmarkVersion).toBe("1.0.0");

    const stats = computeExtendedStats(goldRecords);
    expect(stats.wilson95CI[1]).toBe(100);
    expect(stats.passAtK?.["pass@1"]).toBe(100);

    const fp = captureReproducibilityFingerprint("deadbeef");
    expect(fp.datasetManifestHash).toBe("deadbeef");
    expect(fp.nodeVersion.startsWith("v")).toBe(true);

    const lb = formatLeaderboardMarkdown([{ runId: "gold", summary, stats }]);
    expect(lb).toContain("# ChiselBench Leaderboard");
    expect(lb).toContain("`gold-ref`");
    expect(lb).toContain("95% Wilson CI");
  });

  test("JSONL run-store supports append-only persistence and --resume loading", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-bench-test-"));
    try {
      const predPath = path.join(tmpDir, "predictions.jsonl");
      const row: PredictionRecord = {
        instance_id: "arch-01-cottage",
        task_hash: "abc123",
        model: "test-model",
        regime: "full_dsl",
        feedback: "single_shot",
        status: "completed",
        turns_used: 1,
        inspect_calls: 0,
        undo_calls: 0,
        prompt_tokens: 100,
        completion_tokens: 50,
        latency_ms: 10,
        submission: { taskId: "arch-01-cottage", script: "" },
      };
      appendJsonl(predPath, row);
      const loaded = loadCompletedPredictions(predPath);
      expect(loaded.get("arch-01-cottage")?.model).toBe("test-model");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("3D spatial similarity evaluator computes translation-invariant IoU, 3-view ortho IoU, Chamfer & palette cosine", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const goldEntries = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    }).finalEntries!;

    const exact = computeSpatialSimilarity(goldEntries, goldEntries);
    expect(exact.occupancyIoU).toBe(1);
    expect(exact.orthoViewIoU).toBe(1);
    expect(exact.surfaceChamferDist).toBe(0);
    expect(exact.paletteCosineSim).toBe(1);

    const shifted = goldEntries.map((e) => ({ ...e, x: e.x + 17, y: e.y + 4, z: e.z - 9 }));
    const shiftedSim = computeSpatialSimilarity(shifted, goldEntries);
    expect(shiftedSim.occupancyIoU).toBe(1);
    expect(shiftedSim.surfaceChamferDist).toBe(0);

    const naiveEntries = ChiselEnv.evaluateSubmission(
      cottage,
      { taskId: cottage.id, mode: "replace", script: 'voxel.drawBox([0,0,0],[5,4,5],"stone",true);' },
      { regime: "full_dsl", keepFinalEntries: true },
    ).finalEntries!;
    const diff = computeSpatialSimilarity(naiveEntries, goldEntries);
    expect(diff.occupancyIoU).toBeLessThan(0.5);
    expect(diff.surfaceChamferDist).toBeGreaterThan(0.5);
  });

  test("orthographic + isometric SVG blueprint renderer emits valid 4-panel vector markup", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const goldEntries = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    }).finalEntries!;
    const svg = renderArchitecturalBlueprintSvg(goldEntries, cottage.id);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain("Top Plan (XZ");
    expect(svg).toContain("Isometric Preview");
    expect(svg).toContain("Front Elevation (XY");
    expect(svg).toContain("Side Elevation (ZY");
    expect(svg.trim().endsWith("</svg>")).toBe(true);
  });

  test("evaluateBatchIsolated runs parallel worker pool preserving order across valid & infinite-loop tasks", async () => {
    const t1 = tasks.find((t) => t.id === "arch-01-cottage")!;
    const t2 = tasks.find((t) => t.id === "edit-01-modular-roof-swap")!;
    const recs = await evaluateBatchIsolated(
      [
        { task: t1, submission: t1.referenceSubmission },
        { task: t1, submission: { taskId: t1.id, mode: "replace", script: "while (true) {}" } },
        { task: t2, submission: t2.referenceSubmission },
      ],
      { regime: "full_dsl", concurrency: 2, timeoutMs: 250, wallTimeoutMs: 1500 },
    );
    expect(recs.length).toBe(3);
    expect(recs[0]!.strictPass).toBe(true);
    expect(recs[1]!.executed).toBe(false);
    expect(recs[2]!.strictPass).toBe(true);
  });

  test("trajectory analytics & LaTeX booktabs exporter compute self-correction metrics and valid TeX", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const goldRec = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission);
    const steps: TrajectoryStep[] = [
      { step: 1, timestamp: "t1", tool: "voxel_inspect_lint", args: {}, ok: true, done: false, revision: 0, voxelCount: 10, observation: "2 floating blocks" },
      { step: 2, timestamp: "t2", tool: "voxel_execute", args: {}, ok: false, done: false, revision: 0, voxelCount: 10, observation: "SyntaxError" },
      { step: 3, timestamp: "t3", tool: "voxel_execute", args: {}, ok: true, done: false, revision: 1, voxelCount: 200, observation: "Executed script" },
      { step: 4, timestamp: "t4", tool: "finish", args: {}, ok: true, done: true, revision: 1, voxelCount: 200, observation: "Episode finished." },
    ];
    const zeroMutSteps: TrajectoryStep[] = [
      { step: 1, timestamp: "t1", tool: "voxel_inspect_slice2d", args: {}, ok: true, done: false, revision: 0, voxelCount: 10, observation: "Rendered slice" },
    ];
    const map = new Map<string, TrajectoryStep[]>([
      [cottage.id, steps],
      ["zero-mut", zeroMutSteps],
    ]);
    const analytics = analyzeRunTrajectories(map, [goldRec]);
    expect(analytics.episodeCount).toBe(2);
    expect(analytics.selfCorrectionPassRatePct).toBe(50);
    expect(analytics.zeroMutationRatePct).toBe(50);
    expect(analytics.errorRecoveryRatePct).toBe(100);

    const summary = summarizeEvaluations([goldRec], { label: "gold_ref", regime: "full_dsl" });
    const stats = computeExtendedStats([goldRec]);
    const mainTex = exportLeaderboardLatex([{ runId: "gold", summary, stats }]);
    const trackTex = exportTrackBreakdownLatex([{ runId: "gold", summary, stats }]);
    expect(mainTex).toContain("\\toprule");
    expect(mainTex).toContain("gold\\_ref");
    expect(trackTex).toContain("\\begin{tabular}");
  });

  test("AGS anti-boxiness evaluator flags minimal stone box and rewards crafted architectural geometry", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const goldEval = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    });
    const goldAgs = evaluateGeometricRichness(goldEval.finalEntries!);
    expect(goldAgs.isMinimalBox).toBe(false);
    expect(goldAgs.agsScore).toBeGreaterThan(60);
    expect(goldEval.failureTags).not.toContain("minimal_box");

    const boxEval = ChiselEnv.evaluateSubmission(
      cottage,
      { taskId: cottage.id, mode: "replace", script: 'voxel.drawBox([0,0,0],[8,5,8],"stone",true);' },
      { regime: "full_dsl", keepFinalEntries: true },
    );
    expect(boxEval.geometricRichness?.isMinimalBox).toBe(true);
    expect(boxEval.agsScore).toBeLessThan(15);
    expect(boxEval.failureTags).toContain("minimal_box");
  });

  test("pure-Node multi-view PNG renderer emits valid PNG bytes for VLM consumption", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const entries = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    }).finalEntries!;
    const png = renderMultiViewPng(entries);
    // Standard 8-byte PNG signature
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.length).toBeGreaterThan(1000);
  });

  test("VLM-as-a-Judge supports Hierarchical Validity gating and swapped-order position-bias Elo", async () => {
    const t1 = tasks.find((t) => t.id === "arch-01-cottage")!;
    const t2 = tasks.find((t) => t.id === "sculpt-04-twisting-crystal-spire")!;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-vlm-judge-test-"));
    const dirA = path.join(tmpDir, "runA");
    const dirB = path.join(tmpDir, "runB");

    try {
      for (const t of [t1, t2]) {
        const entries = ChiselEnv.evaluateSubmission(t, t.referenceSubmission, {
          keepFinalEntries: true,
        }).finalEntries!;
        const png = renderMultiViewPng(entries);
        for (const d of [dirA, dirB]) {
          const artDir = path.join(d, "artifacts", t.id);
          fs.mkdirSync(artDir, { recursive: true });
          fs.writeFileSync(path.join(artDir, "preview.png"), png);
        }
      }

      const evalA1 = ChiselEnv.evaluateSubmission(t1, t1.referenceSubmission);
      const evalA2 = ChiselEnv.evaluateSubmission(t2, { taskId: t2.id, mode: "replace", script: 'voxel.drawBox([0,0,0],[4,4,4],"stone",true);' });

      const mockSingleFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    silhouette_and_massing: 5,
                    facade_articulation: 4,
                    material_harmony: 5,
                    prompt_style_fidelity: 4,
                    rationale: "Strong pitched roof and trim articulation.",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );

      const single = await judgeSingleRunWithVlm({
        runDir: dirA,
        tasks: [t1, t2],
        evaluations: [evalA1, evalA2],
        client: { apiKey: "mock", baseUrl: "mock/v1", model: "mock-vlm", fetchImpl: mockSingleFetch },
      });
      expect(single.judgedTasks).toBe(2);
      // t1 passes strictPass -> full 87.5; t2 fails strictPass -> hierarchically gated to 43.8
      expect(single.judgments[0]!.rawAestheticScore).toBe(87.5);
      expect(single.judgments[0]!.gatedAestheticScore).toBe(87.5);
      expect(single.judgments[1]!.gatedAestheticScore).toBe(43.8);

      // Pairwise test: pair 1 consistent (A wins both orders), pair 2 position-biased (always picks "1")
      let callIdx = 0;
      const mockPairFetch: typeof fetch = async () => {
        callIdx++;
        const winner = callIdx === 1 ? "1" : callIdx === 2 ? "2" : "1";
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ winner, rationale: "mock" }) } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const pair = await judgePairwiseRunsWithVlm({
        labelA: "runA",
        runDirA: dirA,
        labelB: "runB",
        runDirB: dirB,
        tasks: [t1, t2],
        client: { apiKey: "mock", baseUrl: "mock/v1", model: "mock-vlm", fetchImpl: mockPairFetch },
      });
      expect(pair.comparedTasks).toBe(2);
      expect(pair.winsA).toBe(1);
      expect(pair.winsB).toBe(0);
      expect(pair.ties).toBe(1);
      expect(pair.positionConsistencyPct).toBe(50);
      expect(pair.eloA).toBeGreaterThan(pair.eloB);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("minAgsScore hard gate blocks minimal-box reward hacking even when all other checks pass", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const gatedTask = {
      ...cottage,
      constraints: {
        minVoxels: 50,
        minAgsScore: 40,
      },
    };
    const boxEval = ChiselEnv.evaluateSubmission(gatedTask, {
      taskId: gatedTask.id,
      mode: "replace",
      script: 'voxel.drawBox([0,0,0],[5,4,5],"stone",true);',
    });
    expect(boxEval.executed).toBe(true);
    expect(boxEval.strictPass).toBe(false);
    expect(boxEval.failureTags).toContain("minimal_box");
    expect(boxEval.constraintChecks.some((c) => c.name === "minAgsScore" && !c.passed)).toBe(true);

    const goldEval = ChiselEnv.evaluateSubmission(gatedTask, gatedTask.referenceSubmission);
    expect(goldEval.strictPass).toBe(true);
    expect(goldEval.constraintChecks.some((c) => c.name === "minAgsScore" && c.passed)).toBe(true);
  });

  test("air-block hygiene in AGS/spatial-similarity and XML escaping in SVG blueprints", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const goldEntries = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission, {
      keepFinalEntries: true,
    }).finalEntries!;
    const withAir = [
      ...goldEntries,
      { x: 99, y: 99, z: 99, type: "minecraft:air", element: "air" },
    ];
    expect(evaluateGeometricRichness(withAir)).toEqual(evaluateGeometricRichness(goldEntries));
    const sim = computeSpatialSimilarity(withAir, goldEntries);
    expect(sim.occupancyIoU).toBe(1);
    expect(sim.surfaceChamferDist).toBe(0);
    expect(sim.paletteCosineSim).toBe(1);

    const svg = renderArchitecturalBlueprintSvg(withAir, "A & B <test>");
    expect(svg).toContain("A &amp; B &lt;test&gt;");
    expect(svg).not.toContain("A & B <test>");
  });

  test("multi-sample compareRuns preserves all sample pairs & trajectory-analytics avoids passing-lint false positives", () => {
    const cottage = tasks.find((t) => t.id === "arch-01-cottage")!;
    const passRec = ChiselEnv.evaluateSubmission(cottage, cottage.referenceSubmission);
    const failRec = ChiselEnv.evaluateSubmission(cottage, {
      taskId: cottage.id,
      mode: "replace",
      script: 'voxel.drawBox([0,0,0],[4,4,4],"stone",true);',
    });

    const cmp = compareRuns(
      "runA",
      [
        { ...failRec, sample_id: 0 },
        { ...passRec, sample_id: 1 },
      ],
      "runB",
      [
        { ...passRec, sample_id: 0 },
        { ...passRec, sample_id: 1 },
      ],
    );
    expect(cmp.sharedTasks).toBe(2);
    expect(cmp.gained.length).toBe(1);
    expect(cmp.bothPass.length).toBe(1);

    const cleanSteps: TrajectoryStep[] = [
      { step: 1, timestamp: "t1", tool: "voxel_execute", args: {}, ok: true, done: false, revision: 1, voxelCount: 200, observation: "Executed script" },
      { step: 2, timestamp: "t2", tool: "voxel_inspect_lint", args: {}, ok: true, done: false, revision: 1, voxelCount: 200, observation: "Passed (0 floating, 0 leaks, 0 issues)" },
      { step: 3, timestamp: "t3", tool: "voxel_execute", args: {}, ok: true, done: false, revision: 2, voxelCount: 210, observation: "Executed script" },
    ];
    const analytics = analyzeRunTrajectories(new Map([[cottage.id, cleanSteps]]), [passRec]);
    expect(analytics.episodes[0]!.attemptedRecovery).toBe(false);
    expect(analytics.selfCorrectionPassRatePct).toBe(0);
  });

  test("VLM judge automatically retries transient HTTP 429 rate limits", async () => {
    const t1 = tasks.find((t) => t.id === "arch-01-cottage")!;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-vlm-retry-test-"));
    try {
      const entries = ChiselEnv.evaluateSubmission(t1, t1.referenceSubmission, {
        keepFinalEntries: true,
      }).finalEntries!;
      const artDir = path.join(tmpDir, "artifacts", t1.id);
      fs.mkdirSync(artDir, { recursive: true });
      fs.writeFileSync(path.join(artDir, "preview.png"), renderMultiViewPng(entries));

      let attempts = 0;
      const flakyFetch: typeof fetch = async () => {
        attempts++;
        if (attempts === 1) {
          return new Response("rate limited", { status: 429 });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    silhouette_and_massing: 4,
                    facade_articulation: 4,
                    material_harmony: 4,
                    prompt_style_fidelity: 4,
                    rationale: "Recovered after retry.",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const eval1 = ChiselEnv.evaluateSubmission(t1, t1.referenceSubmission);
      const res = await judgeSingleRunWithVlm({
        runDir: tmpDir,
        tasks: [t1],
        evaluations: [eval1],
        client: {
          apiKey: "mock",
          baseUrl: "mock/v1",
          model: "mock-vlm",
          maxRetries: 2,
          retryBaseDelayMs: 5,
          fetchImpl: flakyFetch,
        },
      });
      expect(attempts).toBe(2);
      expect(res.judgedTasks).toBe(1);
      expect(res.meanGatedAesthetic).toBe(75);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("loadCompletedPredictions skips status=error rows and runAgentBenchmark deduplicates predictions on --resume", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-resume-dedup-test-"));
    try {
      const predPath = path.join(tmpDir, "predictions.jsonl");
      const subset = tasks.slice(0, 2);
      const errRow: PredictionRecord = {
        instance_id: subset[0]!.id,
        task_hash: subset[0]!.contentHash,
        model: "reference-gold",
        regime: "full_dsl",
        feedback: "lint_slice2d",
        status: "error",
        turns_used: 1,
        inspect_calls: 0,
        undo_calls: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        latency_ms: 5,
        error: "transient failure",
        submission: { taskId: subset[0]!.id, script: "" },
      };
      appendJsonl(predPath, errRow);
      expect(loadCompletedPredictions(predPath).size).toBe(0);

      const res = await runAgentBenchmark(ReferenceGoldAdapter, {
        tasks: subset,
        datasetManifestHash: "manifest-hash",
        runDir: tmpDir,
        regime: "full_dsl",
        feedback: "lint_slice2d",
        resume: true,
      });
      const rows = readJsonl<PredictionRecord>(res.predictionsPath);
      expect(rows.length).toBe(2);
      expect(rows.every((r) => r.status === "completed")).toBe(true);
      expect(auditPredictionsRows(rows, subset).passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("fault-injector roof_leak skips water/pool floor cells (verified on arch-08-desert-courtyard-riad)", () => {
    const riad = tasks.find((t) => t.id === "arch-08-desert-courtyard-riad")!;
    const cleanEval = ChiselEnv.evaluateSubmission(riad, riad.referenceSubmission, {
      regime: "full_dsl",
      keepFinalEntries: true,
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-riad-fault-test-"));
    try {
      const synthDir = path.join(tmpDir, "tasks", "spatial_repair", "synth-riad-leak");
      synthesizeRepairTaskFromEntries(cleanEval.finalEntries!, {
        id: "synth-riad-leak",
        title: "Riad Courtyard Leak Repair",
        difficulty: "medium",
        split: "test",
        faults: ["roof_leak", "floating_cluster"],
        seed: 101,
        outputTaskDir: synthDir,
      });
      const loaded = loadDatasetTasks({ datasetDir: tmpDir });
      const audit = validateDataset(loaded);
      expect(audit.errors).toEqual([]);
      expect(audit.passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("declarative experiment matrix runner supports --dry-run and offline multi-cell leaderboard + LaTeX export", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chisel-matrix-test-"));
    const datasetDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "dataset");
    const matrixConfig = {
      name: "unit-test-matrix",
      outputDir: tmpDir,
      runs: [
        { id: "gold_arch_dev", baseline: "reference" as const, split: "dev" as const, track: "arch_gen" as const },
        { id: "naive_arch_dev", baseline: "naive" as const, split: "dev" as const, track: "arch_gen" as const },
      ],
    };
    try {
      const dry = await runExperimentMatrix(matrixConfig, {
        datasetDir,
        datasetManifestHash: "test-hash",
        dryRun: true,
      });
      expect(dry.outcomes.length).toBe(0);
      expect(dry.leaderboardMarkdown).toContain("Dry run");

      const real = await runExperimentMatrix(matrixConfig, {
        datasetDir,
        datasetManifestHash: "test-hash",
      });
      expect(real.outcomes.length).toBe(2);
      expect(real.outcomes[0]!.summary.overall.strictPassRate).toBe(100);
      expect(real.outcomes[1]!.summary.overall.strictPassRate).toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "leaderboard.md"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, "tables.tex"))).toBe(true);
      expect(real.latexTables).toContain("\\toprule");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
