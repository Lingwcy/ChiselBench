import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import type {
  ConstraintCheckItem,
  FailureTag,
  RoomTopologyReport,
  TaskConstraints,
} from "../schema/types.ts";
import { bareBlockId, isLightSourceBlock } from "./functional-features.ts";

/**
 * Evaluates interior room lighting coverage:
 * Finds covered walkable floor cells (solid floor at y, 2 air blocks above, roof/ceiling overhead)
 * and measures what fraction are within Manhattan distance <= 8 of an interior light source.
 */
export function evaluateRoomTopology(
  entries: readonly VoxelSceneEntry[],
  constraints: TaskConstraints,
): {
  readonly report: RoomTopologyReport;
  readonly checks: ConstraintCheckItem[];
  readonly failureTags: FailureTag[];
} {
  const map = new Map<string, VoxelSceneEntry>();
  const columnTopY = new Map<string, number>();
  const lights: Array<readonly [number, number, number]> = [];

  for (const e of entries) {
    if (e.type === "minecraft:air") continue;
    map.set(`${e.x},${e.y},${e.z}`, e);
    const b = bareBlockId(e.type);
    if (!b.includes("leaves") && b !== "vine") {
      const xz = `${e.x},${e.z}`;
      const prev = columnTopY.get(xz);
      if (prev === undefined || e.y > prev) columnTopY.set(xz, e.y);
    }
    if (isLightSourceBlock(e.type)) {
      lights.push([e.x, e.y, e.z]);
    }
  }

  let interiorFloorCells = 0;
  let litInteriorCells = 0;
  const maxLightDist = 8;

  for (const e of entries) {
    if (e.type === "minecraft:air") continue;
    const el = (e.element || "").toLowerCase();
    if (el.includes("terrain") || el.includes("flora") || el.includes("roof") || el.includes("path")) {
      continue;
    }
    const b = bareBlockId(e.type);
    if (b === "water" || b === "lava" || b.endsWith("_door") || b.includes("leaves")) continue;

    // Must have 2 blocks of headroom AND a solid cover above (true covered interior floor)
    const topY = columnTopY.get(`${e.x},${e.z}`);
    if (topY === undefined || topY <= e.y + 2) continue;
    if (map.has(`${e.x},${e.y + 1},${e.z}`) || map.has(`${e.x},${e.y + 2},${e.z}`)) continue;

    interiorFloorCells++;
    const fy = e.y + 1;
    let lit = false;
    for (const [lx, ly, lz] of lights) {
      const dist = Math.abs(e.x - lx) + Math.abs(fy - ly) + Math.abs(e.z - lz);
      if (dist <= maxLightDist) {
        lit = true;
        break;
      }
    }
    if (lit) litInteriorCells++;
  }

  const interiorLightCoverage =
    interiorFloorCells === 0 ? 1 : Math.round((litInteriorCells / interiorFloorCells) * 1000) / 1000;

  const checks: ConstraintCheckItem[] = [];
  const failureTags: FailureTag[] = [];

  if (constraints.minInteriorLightCoverage !== undefined) {
    const passed = interiorFloorCells > 0 && interiorLightCoverage >= constraints.minInteriorLightCoverage;
    if (!passed) failureTags.push("low_light_coverage");
    checks.push({
      evaluator: "room_topology",
      name: "minInteriorLightCoverage",
      passed,
      actual: `${Math.round(interiorLightCoverage * 100)}% (${litInteriorCells}/${interiorFloorCells})`,
      expected: `>= ${Math.round(constraints.minInteriorLightCoverage * 100)}%`,
    });
  }

  return {
    report: {
      interiorFloorCells,
      litInteriorCells,
      interiorLightCoverage,
      lightSourceCount: lights.length,
    },
    checks,
    failureTags,
  };
}
