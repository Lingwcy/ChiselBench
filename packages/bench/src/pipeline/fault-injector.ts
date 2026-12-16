import fs from "node:fs";
import path from "node:path";
import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import {
  decodeMinecraftBlueprint,
  encodeSpongeSchem,
} from "../engine/voxel/io/index.ts";
import { lintVoxelScene } from "../engine/voxel/linter.ts";
import type {
  DatasetSplit,
  ExpectedInitialDefects,
  TaskDifficulty,
  TaskManifestFile,
} from "../schema/types.ts";
import { computeBoundingBox, bareBlockId } from "../evaluators/functional-features.ts";

export type FaultKind = "floating_cluster" | "roof_leak" | "door_obstruction";

export type SynthesizeRepairTaskOptions = {
  readonly id: string;
  readonly title: string;
  readonly difficulty: TaskDifficulty;
  readonly split: DatasetSplit;
  readonly faults: readonly FaultKind[];
  readonly seed?: number;
  readonly outputTaskDir: string;
};

/**
 * Deterministic xorshift32 PRNG for reproducible fault placement.
 */
function createRng(seed: number): () => number {
  let s = (seed | 0) || 1337;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}

/**
 * Ingests any clean voxel scene (or `.schem` / `.litematic` blueprint), deterministically
 * injects verifiable structural faults, verifies the corrupted `.schem` fails `lintVoxelScene`,
 * synthesizes the exact minimal surgical `reference.js` repair script, and writes a complete
 * data-driven task directory (`task.json` + `init.schem` + `reference.js`).
 */
export function synthesizeRepairTaskFromEntries(
  cleanEntries: readonly VoxelSceneEntry[],
  options: SynthesizeRepairTaskOptions,
): { readonly taskDir: string; readonly manifest: TaskManifestFile; readonly repairScript: string } {
  const cleanLint = lintVoxelScene(cleanEntries);
  if (!cleanLint.passed) {
    throw new Error(
      `Source blueprint for "${options.id}" is not clean before fault injection: ${cleanLint.summary}`,
    );
  }

  const rng = createRng(options.seed ?? 42);
  const map = new Map<string, VoxelSceneEntry>();
  for (const e of cleanEntries) {
    if (e.type === "minecraft:air") continue;
    map.set(`${e.x},${e.y},${e.z}`, { ...e });
  }

  const solidClean = Array.from(map.values());
  const bbox = computeBoundingBox(solidClean);
  const repairLines: string[] = [];
  const promptFaultDescs: string[] = [];
  const expectedDefects: Record<string, boolean> = {};

  // 1. Inject floating cluster outside east side of bounding box
  if (options.faults.includes("floating_cluster")) {
    const fx = bbox.max[0] + 3;
    const fy = Math.max(bbox.min[1] + 5, Math.floor((bbox.min[1] + bbox.max[1]) * 0.65));
    const fz = Math.floor(bbox.min[2] + (bbox.max[2] - bbox.min[2]) * (0.3 + 0.4 * rng()));
    for (let dx = 0; dx <= 1; dx++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dz = 0; dz <= 1; dz++) {
          const x = fx + dx;
          const y = fy + dy;
          const z = fz + dz;
          map.set(`${x},${y},${z}`, {
            x,
            y,
            z,
            type: "minecraft:cracked_stone_bricks",
            element: "debris",
          });
        }
      }
    }
    repairLines.push(
      `// Remove injected floating debris cluster`,
      `voxel.eraseFill([${fx}, ${fy}, ${fz}], [${fx + 1}, ${fy + 1}, ${fz + 1}]);`,
    );
    promptFaultDescs.push("a detached floating stone cluster hovering outside the building");
    expectedDefects.expectFloating = true;
  }

  // 2. Inject indoor roof leak by punching a 2x2 vertical shaft through the highest roof blocks
  //    directly above an enclosed interior floor cell
  if (options.faults.includes("roof_leak")) {
    const columnTop = new Map<string, number>();
    for (const e of map.values()) {
      const b = bareBlockId(e.type);
      if (b.includes("leaves") || b === "vine") continue;
      const xz = `${e.x},${e.z}`;
      const prev = columnTop.get(xz);
      if (prev === undefined || e.y > prev) columnTop.set(xz, e.y);
    }

    // Find an interior floor cell near the center with headroom and a roof above
    const cx = Math.round((bbox.min[0] + bbox.max[0]) * 0.5);
    const cz = Math.round((bbox.min[2] + bbox.max[2]) * 0.5);
    let holePos: readonly [number, number, number] | undefined;

    for (let r = 0; r <= 4 && !holePos; r++) {
      for (let dx = -r; dx <= r && !holePos; dx++) {
        for (let dz = -r; dz <= r && !holePos; dz++) {
          const x = cx + dx;
          const z = cz + dz;
          const topY = columnTop.get(`${x},${z}`);
          if (topY === undefined || topY <= bbox.min[1] + 3) continue;
          const floor = map.get(`${x},${bbox.min[1]},${z}`);
          const floorBare = floor ? bareBlockId(floor.type) : "";
          const walkableFloor =
            Boolean(floor) &&
            floorBare !== "water" &&
            floorBare !== "lava" &&
            !floorBare.endsWith("_door") &&
            !floorBare.includes("leaves");
          if (
            walkableFloor &&
            !map.has(`${x},${bbox.min[1] + 1},${z}`) &&
            !map.has(`${x},${bbox.min[1] + 2},${z}`)
          ) {
            holePos = [x, topY, z];
          }
        }
      }
    }

    if (!holePos) {
      throw new Error(`Could not locate an enclosed interior ceiling for roof_leak in "${options.id}".`);
    }

    const [hx, hTopY, hz] = holePos;
    const removedRoofBlocks: VoxelSceneEntry[] = [];
    for (let dx = 0; dx <= 1; dx++) {
      for (let dz = 0; dz <= 1; dz++) {
        for (let y = bbox.min[1] + 3; y <= hTopY + 1; y++) {
          const k = `${hx + dx},${y},${hz + dz}`;
          const existing = map.get(k);
          if (existing) {
            removedRoofBlocks.push(existing);
            map.delete(k);
          }
        }
      }
    }

    repairLines.push(`// Restore punctured roof blocks`);
    repairLines.push(`voxel.setElementName("roof");`);
    for (const blk of removedRoofBlocks) {
      const stateArg = blk.state ? `, ${JSON.stringify(blk.state)}` : "";
      repairLines.push(
        `voxel.placeBlock([${blk.x}, ${blk.y}, ${blk.z}], ${JSON.stringify(blk.type)}${stateArg});`,
      );
    }
    promptFaultDescs.push("an indoor roof leak hole exposing the interior floor to the sky");
    expectedDefects.expectRoofLeaks = true;
  }

  // 3. Inject doorway obstruction directly in front/behind an existing bottom door
  if (options.faults.includes("door_obstruction")) {
    const doors = Array.from(map.values()).filter(
      (e) =>
        bareBlockId(e.type).endsWith("_door") &&
        !bareBlockId(e.type).includes("trapdoor") &&
        (e.state?.half ?? "bottom") === "bottom",
    );
    if (doors.length === 0) {
      throw new Error(`No doors found in blueprint "${options.id}" for door_obstruction fault.`);
    }
    const target = doors[0]!;
    const facing = target.state?.facing ?? "south";
    const [nx, nz] =
      facing === "north"
        ? [0, -1]
        : facing === "south"
          ? [0, 1]
          : facing === "east"
            ? [1, 0]
            : [-1, 0];

    const bx = target.x - nx;
    const bz = target.z - nz;
    for (const dy of [0, 1]) {
      const y = target.y + dy;
      map.set(`${bx},${y},${bz}`, {
        x: bx,
        y,
        z: bz,
        type: "minecraft:cobblestone",
        element: "debris",
      });
    }
    repairLines.push(
      `// Clear injected doorway obstruction`,
      `voxel.eraseFill([${bx}, ${target.y}, ${bz}], [${bx}, ${target.y + 1}, ${bz}]);`,
    );
    promptFaultDescs.push("cobblestone debris obstructing the main doorway");
    expectedDefects.expectDoorIssues = true;
  }

  const corruptedEntries = Array.from(map.values());
  const corruptedLint = lintVoxelScene(corruptedEntries);
  if (corruptedLint.passed) {
    throw new Error(
      `Fault injection for "${options.id}" did not trigger any lint failures!`,
    );
  }

  // Write binary Sponge `.schem`, `reference.js`, and `task.json`
  fs.mkdirSync(options.outputTaskDir, { recursive: true });
  const schemBytes = encodeSpongeSchem(corruptedEntries, { name: options.id });
  fs.writeFileSync(path.join(options.outputTaskDir, "init.schem"), schemBytes);

  const repairScript = `${repairLines.join("\n")}\n`;
  fs.writeFileSync(path.join(options.outputTaskDir, "reference.js"), repairScript, "utf8");

  const doorCount = cleanEntries.filter(
    (e) =>
      bareBlockId(e.type).endsWith("_door") &&
      !bareBlockId(e.type).includes("trapdoor") &&
      (e.state?.half ?? "bottom") === "bottom",
  ).length;

  const manifest: TaskManifestFile = {
    id: options.id,
    title: options.title,
    track: "spatial_repair",
    difficulty: options.difficulty,
    split: options.split,
    prompt: `The loaded .schem blueprint has planted architectural defects: ${promptFaultDescs.join("; ")}. Use spatial inspection to locate and repair all defects while preserving at least 90% of the original blueprint.`,
    initBlueprintFile: "init.schem",
    expectedInitialDefects: expectedDefects as ExpectedInitialDefects,
    constraints: {
      minVoxels: Math.max(100, Math.floor(solidClean.length * 0.85)),
      ...(doorCount > 0 ? { minDoors: doorCount } : {}),
      minPreservationRecall: 0.9,
    },
    reference: {
      mode: "patch",
      scriptFile: "reference.js",
    },
  };

  fs.writeFileSync(
    path.join(options.outputTaskDir, "task.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  return { taskDir: options.outputTaskDir, manifest, repairScript };
}

export function synthesizeRepairTaskFromBlueprintFile(
  blueprintPath: string,
  options: SynthesizeRepairTaskOptions,
): { readonly taskDir: string; readonly manifest: TaskManifestFile; readonly repairScript: string } {
  const bytes = fs.readFileSync(blueprintPath);
  const decoded = decodeMinecraftBlueprint(bytes, blueprintPath);
  return synthesizeRepairTaskFromEntries(decoded.entries, options);
}
