import type { ChiselBenchSubmission, ChiselBenchTask } from "../schema/types.ts";
import { ChiselEnv } from "../env/chisel-env.ts";
import { verifyExpectedInitialDefects } from "../evaluators/index.ts";

export type DatasetValidationResult = {
  readonly passed: boolean;
  readonly checkedTasks: number;
  readonly errors: readonly string[];
};

const NAIVE_BOX_SCRIPT = `
  voxel.setElementName("walls");
  voxel.drawBox([0, 0, 0], [6, 4, 6], "stone", true);
`;

/**
 * Automated dataset quality & anti-gaming audit (inspired by SWE-bench & OSWorld-Verified):
 * 1. Unique instance IDs & non-empty prompts
 * 2. Every `spatial_repair` task's initial state genuinely triggers its declared lint defects
 * 3. Every task's gold reference passes 100% (`strictPass === true`)
 * 4. Every task's naive stone-box baseline fails (`strictPass === false`), preventing trivial reward hacking
 */
export function validateDataset(tasks: readonly ChiselBenchTask[]): DatasetValidationResult {
  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (const task of tasks) {
    if (seenIds.has(task.id)) {
      errors.push(`[${task.id}] Duplicate instance ID.`);
    }
    seenIds.add(task.id);

    if (!task.prompt.trim()) {
      errors.push(`[${task.id}] Prompt is empty.`);
    }

    // Check planted defects on initial scene
    if (task.expectedInitialDefects) {
      const env = new ChiselEnv({ regime: "full_dsl", feedback: "lint_slice2d" });
      env.reset(task);
      const initialLint = env.getInitialLint();
      if (!initialLint) {
        errors.push(`[${task.id}] Missing initialLint for repair task.`);
      } else {
        const defectCheck = verifyExpectedInitialDefects(initialLint, task.expectedInitialDefects);
        if (!defectCheck.valid) {
          errors.push(`[${task.id}] Initial defects mismatch: ${defectCheck.mismatches.join(" ")}`);
        }
      }
    }

    // Check gold reference passes 100%
    const goldEval = ChiselEnv.evaluateSubmission(task, task.referenceSubmission, {
      regime: "full_dsl",
    });
    if (!goldEval.executed) {
      errors.push(`[${task.id}] Gold reference execution failed: ${goldEval.executionError}`);
    } else if (!goldEval.strictPass) {
      const failed = goldEval.constraintChecks
        .filter((c) => !c.passed)
        .map((c) => `${c.name}(${c.actual}/${c.expected})`);
      errors.push(
        `[${task.id}] Gold reference did not strictPass (tags=${goldEval.failureTags.join(",")}; checks=${failed.join(", ")})`,
      );
    }

    // Check naive baseline fails (anti-gaming sanity check)
    const naiveSub: ChiselBenchSubmission = {
      taskId: task.id,
      modelId: "naive-audit",
      mode: "replace",
      script: NAIVE_BOX_SCRIPT,
    };
    const naiveEval = ChiselEnv.evaluateSubmission(task, naiveSub, { regime: "full_dsl" });
    if (naiveEval.strictPass) {
      errors.push(`[${task.id}] Anti-gaming FAILED: naive stone box passed strictPass!`);
    }
  }

  return {
    passed: errors.length === 0,
    checkedTasks: tasks.length,
    errors,
  };
}
