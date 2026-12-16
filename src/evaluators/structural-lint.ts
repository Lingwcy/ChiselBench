import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import {
  lintVoxelScene,
  type VoxelLintReport,
} from "../engine/voxel/linter.ts";
import type {
  ExpectedInitialDefects,
  FailureTag,
  TaskConstraints,
  ToolRegime,
} from "../schema/types.ts";

const HIGH_LEVEL_DSL_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly label: string }> =
  [
    { pattern: /\b(?:voxel\s*\.\s*)?arch\s*\./, label: "voxel.arch.*" },
    { pattern: /\b(?:voxel\s*\.\s*)?sdf\s*\./, label: "voxel.sdf.*" },
    { pattern: /\b(?:voxel\s*\.\s*)?curves\s*\./, label: "voxel.curves.*" },
    { pattern: /\b(?:voxel\s*\.\s*)?terrain\s*\./, label: "voxel.terrain.*" },
    { pattern: /\b(?:voxel\s*\.\s*)?flora\s*\./, label: "voxel.flora.*" },
    { pattern: /\b(?:voxel\s*\.\s*)?shade\s*\./, label: "voxel.shade.*" },
    {
      pattern: /\bvoxel\s*\[\s*["'`](?:arch|sdf|curves|terrain|flora|shade)["'`]\s*\]/,
      label: 'voxel["<dsl>"]',
    },
    {
      pattern: /\{[^}]*\b(?:arch|sdf|curves|terrain|flora|shade)\b[^}]*\}\s*=\s*voxel\b/,
      label: "destructuring DSL from voxel",
    },
    { pattern: /\bvoxelizeSdf\s*\(/, label: "voxelizeSdf()" },
    { pattern: /\bsweepSpline\s*\(/, label: "sweepSpline()" },
    { pattern: /\bdecorateSpline\s*\(/, label: "decorateSpline()" },
    { pattern: /\bweather\s*\(/, label: "weather()" },
    { pattern: /\bautoLight\s*\(/, label: "autoLight()" },
  ];

function stripComments(script: string): string {
  return script.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

export function validateToolRegime(script: string, regime: ToolRegime): void {
  if (regime === "full_dsl") return;
  const code = stripComments(script);
  for (const { pattern, label } of HIGH_LEVEL_DSL_PATTERNS) {
    if (pattern.test(code)) {
      throw new Error(
        `Tool regime "${regime}" forbids high-level DSL construct "${label}". Use low-level primitives only.`,
      );
    }
  }
}

export function runStructuralLint(
  entries: readonly VoxelSceneEntry[],
  constraints: TaskConstraints,
): VoxelLintReport {
  return lintVoxelScene(entries, {
    ...(constraints.allowFloatingElements
      ? { allowFloatingElements: constraints.allowFloatingElements }
      : {}),
  });
}

export function countLintDefects(lint: VoxelLintReport): number {
  return (
    lint.floatingClusters.length +
    lint.roofLeakCount +
    lint.doorIssues.length +
    lint.stairHeadroomIssues.length +
    lint.unreachableDoors.length
  );
}

export function scoreStructuralLint(lint: VoxelLintReport): {
  readonly tsiScore: number;
  readonly failureTags: FailureTag[];
} {
  if (lint.totalVoxels === 0) return { tsiScore: 0, failureTags: ["execution_error"] };

  const tags: FailureTag[] = [];
  const groundedRatio = lint.groundedVoxels / Math.max(1, lint.totalVoxels);
  const groundingPts = lint.floatingVoxelCount === 0 ? 20 : Math.max(0, groundedRatio * 15);
  if (lint.floatingVoxelCount > 0) tags.push("floating_blocks");

  const roofPts =
    lint.roofLeakCount === 0 ? 20 : Math.max(0, 20 - Math.min(20, lint.roofLeakCount * 4));
  if (lint.roofLeakCount > 0) tags.push("roof_leak");

  const doorPts =
    lint.doorIssues.length === 0 ? 20 : Math.max(0, 20 - lint.doorIssues.length * 10);
  if (lint.doorIssues.length > 0) tags.push("door_blocked");

  const stairPts =
    lint.stairHeadroomIssues.length === 0
      ? 20
      : Math.max(0, 20 - lint.stairHeadroomIssues.length * 10);
  if (lint.stairHeadroomIssues.length > 0) tags.push("stair_headroom");

  const reachPts =
    lint.unreachableDoors.length === 0 ? 20 : Math.max(0, 20 - lint.unreachableDoors.length * 10);
  if (lint.unreachableDoors.length > 0) tags.push("unreachable_door");

  return {
    tsiScore: Math.round((groundingPts + roofPts + doorPts + stairPts + reachPts) * 10) / 10,
    failureTags: tags,
  };
}

export function verifyExpectedInitialDefects(
  lint: VoxelLintReport,
  expected: ExpectedInitialDefects,
): { readonly valid: boolean; readonly mismatches: string[] } {
  const mismatches: string[] = [];
  if (expected.expectFloating && lint.floatingVoxelCount === 0) {
    mismatches.push("Expected floating clusters in initial scene, but found 0.");
  }
  if (expected.expectRoofLeaks && lint.roofLeakCount === 0) {
    mismatches.push("Expected indoor roof leaks in initial scene, but found 0.");
  }
  if (expected.expectDoorIssues && lint.doorIssues.length === 0) {
    mismatches.push("Expected obstructed doors in initial scene, but found 0.");
  }
  if (expected.expectStairHeadroomIssues && lint.stairHeadroomIssues.length === 0) {
    mismatches.push("Expected stair headroom collisions in initial scene, but found 0.");
  }
  if (expected.expectUnreachableDoors && lint.unreachableDoors.length === 0) {
    mismatches.push("Expected unreachable doors in initial scene, but found 0.");
  }
  return { valid: mismatches.length === 0, mismatches };
}
