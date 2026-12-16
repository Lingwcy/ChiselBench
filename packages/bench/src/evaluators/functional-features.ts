import type { BoundingBox, VoxelSceneEntry } from "../engine/shared/voxel.ts";
import type { VoxelLintReport } from "../engine/voxel/linter.ts";
import type { ConstraintCheckItem, FailureTag, TaskConstraints } from "../schema/types.ts";

export function bareBlockId(type: string): string {
  return type.startsWith("minecraft:") ? type.slice("minecraft:".length) : type;
}

export function isLightSourceBlock(type: string): boolean {
  const b = bareBlockId(type);
  return (
    b === "lantern" ||
    b.endsWith("_lantern") ||
    b === "torch" ||
    b.endsWith("_torch") ||
    b === "glowstone" ||
    b === "sea_lantern" ||
    b === "shroomlight" ||
    b.endsWith("_froglight") ||
    b === "campfire" ||
    b === "soul_campfire" ||
    b === "redstone_lamp" ||
    b === "end_rod" ||
    b === "jack_o_lantern"
  );
}

export function computeBoundingBox(entries: readonly VoxelSceneEntry[]): BoundingBox {
  if (entries.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const e of entries) {
    if (e.x < minX) minX = e.x;
    if (e.y < minY) minY = e.y;
    if (e.z < minZ) minZ = e.z;
    if (e.x > maxX) maxX = e.x;
    if (e.y > maxY) maxY = e.y;
    if (e.z > maxZ) maxZ = e.z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

export function evaluateFunctionalFeatures(
  entries: readonly VoxelSceneEntry[],
  lint: VoxelLintReport,
  constraints: TaskConstraints,
): {
  readonly checks: ConstraintCheckItem[];
  readonly failureTags: FailureTag[];
  readonly uniqueMaterials: number;
  readonly bbox: BoundingBox;
} {
  const nonAir = entries.filter((e) => e.type !== "minecraft:air");
  const bbox = computeBoundingBox(nonAir);
  const spanX = nonAir.length === 0 ? 0 : bbox.max[0] - bbox.min[0] + 1;
  const spanY = nonAir.length === 0 ? 0 : bbox.max[1] - bbox.min[1] + 1;
  const spanZ = nonAir.length === 0 ? 0 : bbox.max[2] - bbox.min[2] + 1;

  const materials = new Set<string>();
  const elementsLower = new Set<string>();
  let doorCount = 0;
  let glassCount = 0;
  let lightCount = 0;
  let stairCount = 0;

  for (const e of nonAir) {
    materials.add(e.type);
    elementsLower.add((e.element || "default").toLowerCase());
    const b = bareBlockId(e.type);
    const doorHalf: string = e.state?.half ?? "bottom";
    if (b.endsWith("_door") && !b.includes("trapdoor") && (doorHalf === "bottom" || doorHalf === "lower")) {
      doorCount++;
    }
    if (b.includes("glass")) glassCount++;
    if (isLightSourceBlock(e.type)) lightCount++;
    if (b.endsWith("_stairs")) stairCount++;
  }

  const checks: ConstraintCheckItem[] = [];
  const tags = new Set<FailureTag>();

  if (constraints.minVoxels !== undefined) {
    const passed = nonAir.length >= constraints.minVoxels;
    if (!passed) tags.add("scale_mismatch");
    checks.push({
      evaluator: "geometry_scale",
      name: "minVoxels",
      passed,
      actual: nonAir.length,
      expected: `>= ${constraints.minVoxels}`,
    });
  }

  if (constraints.maxVoxels !== undefined) {
    const passed = nonAir.length <= constraints.maxVoxels;
    if (!passed) tags.add("scale_mismatch");
    checks.push({
      evaluator: "geometry_scale",
      name: "maxVoxels",
      passed,
      actual: nonAir.length,
      expected: `<= ${constraints.maxVoxels}`,
    });
  }

  if (constraints.minSpan) {
    const [reqX, reqY, reqZ] = constraints.minSpan;
    const passed = spanX >= reqX && spanY >= reqY && spanZ >= reqZ;
    if (!passed) tags.add("scale_mismatch");
    checks.push({
      evaluator: "geometry_scale",
      name: "minSpan",
      passed,
      actual: `${spanX}x${spanY}x${spanZ}`,
      expected: `>= ${reqX}x${reqY}x${reqZ}`,
    });
  }

  if (constraints.requiredElements) {
    for (const reqEl of constraints.requiredElements) {
      const needle = reqEl.toLowerCase();
      const passed = Array.from(elementsLower).some((el) => el.includes(needle));
      if (!passed) tags.add("missing_element");
      checks.push({
        evaluator: "semantic_elements",
        name: `element:${reqEl}`,
        passed,
        actual: passed ? "present" : "missing",
        expected: `contains "${reqEl}"`,
      });
    }
  }

  if (constraints.minUniqueMaterials !== undefined) {
    const passed = materials.size >= constraints.minUniqueMaterials;
    if (!passed) tags.add("missing_feature");
    checks.push({
      evaluator: "functional_features",
      name: "minUniqueMaterials",
      passed,
      actual: materials.size,
      expected: `>= ${constraints.minUniqueMaterials}`,
    });
  }

  if (constraints.requiredBlockPatterns) {
    const matList = Array.from(materials).map(bareBlockId);
    for (const pat of constraints.requiredBlockPatterns) {
      const needle = pat.toLowerCase();
      const passed = matList.some((m) => m.includes(needle));
      if (!passed) tags.add("missing_feature");
      checks.push({
        evaluator: "functional_features",
        name: `blockPattern:${pat}`,
        passed,
        actual: passed ? "present" : "missing",
        expected: `contains "${pat}"`,
      });
    }
  }

  if (constraints.minDoors !== undefined) {
    const passed = doorCount >= constraints.minDoors;
    if (!passed) tags.add("missing_feature");
    checks.push({
      evaluator: "functional_features",
      name: "minDoors",
      passed,
      actual: doorCount,
      expected: `>= ${constraints.minDoors}`,
    });
  }

  if (constraints.minGlassBlocks !== undefined) {
    const passed = glassCount >= constraints.minGlassBlocks;
    if (!passed) tags.add("missing_feature");
    checks.push({
      evaluator: "functional_features",
      name: "minGlassBlocks",
      passed,
      actual: glassCount,
      expected: `>= ${constraints.minGlassBlocks}`,
    });
  }

  if (constraints.minLightBlocks !== undefined) {
    const passed = lightCount >= constraints.minLightBlocks;
    if (!passed) tags.add("missing_feature");
    checks.push({
      evaluator: "functional_features",
      name: "minLightBlocks",
      passed,
      actual: lightCount,
      expected: `>= ${constraints.minLightBlocks}`,
    });
  }

  if (constraints.minStairBlocks !== undefined) {
    const passed = stairCount >= constraints.minStairBlocks;
    if (!passed) tags.add("missing_feature");
    checks.push({
      evaluator: "functional_features",
      name: "minStairBlocks",
      passed,
      actual: stairCount,
      expected: `>= ${constraints.minStairBlocks}`,
    });
  }

  if (constraints.minWalkableCells !== undefined) {
    const passed = lint.walkableFloorCells >= constraints.minWalkableCells;
    if (!passed) tags.add("low_walkability");
    checks.push({
      evaluator: "functional_features",
      name: "minWalkableCells",
      passed,
      actual: lint.walkableFloorCells,
      expected: `>= ${constraints.minWalkableCells}`,
    });
  }

  return {
    checks,
    failureTags: Array.from(tags),
    uniqueMaterials: materials.size,
    bbox,
  };
}
