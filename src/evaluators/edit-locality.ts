import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import type { VoxelLintReport } from "../engine/voxel/linter.ts";
import type { EditLocalityReport, FailureTag, TaskConstraints } from "../schema/types.ts";
import { countLintDefects } from "./structural-lint.ts";

/**
 * Evaluates Edit Locality & Preservation (ELP) for `spatial_repair` and `modular_edit` tasks.
 * Defect resolution is gated by preservation & protected-module isolation to prevent reward hacking
 * (e.g. deleting the entire building to achieve 0 lint defects).
 */
export function evaluateEditLocality(
  initialEntries: readonly VoxelSceneEntry[],
  finalEntries: readonly VoxelSceneEntry[],
  initialLint: VoxelLintReport,
  finalLint: VoxelLintReport,
  constraints: TaskConstraints,
): {
  readonly report: EditLocalityReport;
  readonly elpScore: number;
  readonly passed: boolean;
  readonly failureTags: FailureTag[];
} {
  const initMap = new Map<string, VoxelSceneEntry>();
  for (const e of initialEntries) {
    if (e.type === "minecraft:air") continue;
    initMap.set(`${e.x},${e.y},${e.z}`, e);
  }

  const finalMap = new Map<string, VoxelSceneEntry>();
  for (const e of finalEntries) {
    if (e.type === "minecraft:air") continue;
    finalMap.set(`${e.x},${e.y},${e.z}`, e);
  }

  let preserved = 0;
  for (const [k, initEntry] of initMap) {
    const finEntry = finalMap.get(k);
    if (finEntry && finEntry.type === initEntry.type) preserved++;
  }

  const unionSize = initMap.size + finalMap.size - preserved;
  const preservationRecall = initMap.size === 0 ? 1 : preserved / initMap.size;
  const jaccardIoU = unionSize === 0 ? 1 : preserved / unionSize;

  let protectedMismatches = 0;
  const prefixes = (constraints.protectedElementPrefixes ?? []).map((p) => p.toLowerCase());
  if (prefixes.length > 0) {
    const matchesProtected = (el: string) => {
      const lower = (el || "").toLowerCase();
      return prefixes.some((p) => lower === p || lower.startsWith(`${p}/`));
    };

    for (const [k, initEntry] of initMap) {
      if (!matchesProtected(initEntry.element)) continue;
      const finEntry = finalMap.get(k);
      if (!finEntry || finEntry.type !== initEntry.type) protectedMismatches++;
    }
    for (const [k, finEntry] of finalMap) {
      if (!matchesProtected(finEntry.element)) continue;
      if (!initMap.has(k)) protectedMismatches++;
    }
  }
  const protectedChecksPassed = protectedMismatches === 0;

  const initialDefectCount = countLintDefects(initialLint);
  const finalDefectCount = countLintDefects(finalLint);
  const defectResolutionRate =
    initialDefectCount === 0
      ? finalDefectCount === 0
        ? 1
        : 0
      : Math.max(0, (initialDefectCount - finalDefectCount) / initialDefectCount);

  const recallTarget = constraints.minPreservationRecall ?? 0.8;
  const recallNormalized = Math.min(1, preservationRecall / Math.max(0.01, recallTarget));
  const isolationFactor = protectedChecksPassed ? 1 : 0.3;
  const effectiveDefectResolution = defectResolutionRate * recallNormalized * isolationFactor;
  const elpScore =
    Math.round((recallNormalized * isolationFactor * 50 + effectiveDefectResolution * 50) * 10) / 10;

  const failureTags: FailureTag[] = [];
  if (preservationRecall < recallTarget) failureTags.push("edit_locality_violation");
  if (!protectedChecksPassed) failureTags.push("protected_module_modified");

  const passed =
    preservationRecall >= recallTarget && protectedChecksPassed && finalDefectCount === 0;

  return {
    report: {
      initialVoxelCount: initMap.size,
      finalVoxelCount: finalMap.size,
      preservedVoxels: preserved,
      preservationRecall: Math.round(preservationRecall * 1000) / 1000,
      jaccardIoU: Math.round(jaccardIoU * 1000) / 1000,
      protectedChecksPassed,
      protectedMismatches,
      initialDefectCount,
      finalDefectCount,
      defectResolutionRate: Math.round(defectResolutionRate * 1000) / 1000,
    },
    elpScore,
    passed,
    failureTags,
  };
}
