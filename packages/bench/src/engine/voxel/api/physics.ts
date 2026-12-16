import type { BlockFacing, BlockState, VoxelNode } from "../../shared/voxel.ts";
import { parseBoundsInput, type BoundsInput } from "./math3d.ts";
import type { VoxelKernelHost } from "./shading.ts";

export type PhysicsRepairOptions = {
  readonly bounds?: BoundsInput;
  /** Solidify floating `*_concrete_powder` to `*_concrete` and underpin floating sand/gravel (default true). */
  readonly repairGravity?: boolean;
  /** Complete broken 1-block doors into valid 2-block `bottom` + `top` pairs (default true). */
  readonly repairDoors?: boolean;
  /** Re-orient, chain-connect, or remove floating detached torches, lanterns, signs, ladders, carpets (default true). */
  readonly repairAttachments?: boolean;
  /** Maximum chain drop length when rescuing floating lanterns below a ceiling (default 4). */
  readonly maxChainRescue?: number;
};

export type PhysicsRepairReport = {
  readonly gravityFixed: number;
  readonly doorsCompleted: number;
  readonly attachmentsFixed: number;
  readonly detachedRemoved: number;
};

function bareId(type: string): string {
  return type.startsWith("minecraft:") ? type.slice("minecraft:".length) : type;
}

function isAirOrNonSupport(node: VoxelNode | undefined): boolean {
  if (!node) return true;
  const b = bareId(node.type);
  return (
    b === "air" ||
    b === "water" ||
    b === "lava" ||
    b === "torch" ||
    b.endsWith("_torch") ||
    b === "lantern" ||
    b.endsWith("_lantern") ||
    b === "candle" ||
    b.endsWith("_candle") ||
    b.endsWith("_carpet") ||
    b === "vine" ||
    b === "glow_lichen" ||
    b === "short_grass" ||
    b === "tall_grass" ||
    b === "pink_petals" ||
    b.endsWith("_sapling")
  );
}

function isHorizontalWallMount(bare: string): boolean {
  return (
    bare === "wall_torch" ||
    bare.endsWith("_wall_torch") ||
    bare.endsWith("_wall_sign") ||
    bare.endsWith("_wall_hanging_sign") ||
    bare.endsWith("_wall_banner") ||
    bare.endsWith("_wall_fan") ||
    bare === "ladder" ||
    bare === "tripwire_hook"
  );
}

function isFloorStandingAttachment(bare: string): boolean {
  return (
    bare === "torch" ||
    bare === "soul_torch" ||
    bare === "redstone_torch" ||
    bare === "candle" ||
    bare.endsWith("_candle") ||
    bare === "flower_pot" ||
    bare.startsWith("potted_") ||
    bare.endsWith("_carpet") ||
    bare.endsWith("_pressure_plate") ||
    bare.endsWith("_sign") && !bare.includes("_wall_") && !bare.includes("_hanging_sign")
  );
}

function isLanternOrBell(bare: string): boolean {
  return bare === "lantern" || bare.endsWith("_lantern") || bare === "bell";
}

function isHangingSign(bare: string): boolean {
  return bare.endsWith("_hanging_sign") && !bare.includes("_wall_");
}

function isGravityBlock(bare: string): boolean {
  return (
    bare === "sand" ||
    bare === "red_sand" ||
    bare === "gravel" ||
    bare === "dragon_egg" ||
    bare === "anvil" ||
    bare === "chipped_anvil" ||
    bare === "damaged_anvil" ||
    bare.endsWith("_concrete_powder")
  );
}

function backSupportDelta(facing: BlockFacing | undefined): readonly [number, number] | null {
  // In vanilla Minecraft, wall-mounted blocks face AWAY from the supporting wall.
  switch (facing) {
    case "north":
      return [0, 1];
    case "south":
      return [0, -1];
    case "east":
      return [-1, 0];
    case "west":
      return [1, 0];
    default:
      return null;
  }
}

const HORIZONTAL_SUPPORTS: ReadonlyArray<{
  readonly facing: BlockFacing;
  readonly backDx: number;
  readonly backDz: number;
}> = [
  { facing: "north", backDx: 0, backDz: 1 },
  { facing: "south", backDx: 0, backDz: -1 },
  { facing: "east", backDx: -1, backDz: 0 },
  { facing: "west", backDx: 1, backDz: 0 },
];

/**
 * Compile-time Minecraft physics & block-state integrity pass.
 * Automatically eliminates floating concrete powder / sand, half-doors, and mid-air torches/lanterns.
 */
export function runPhysicsRepairPass(
  host: VoxelKernelHost,
  options: PhysicsRepairOptions = {},
): PhysicsRepairReport {
  const snapshot = Array.from(host.getAllWorldVoxels());
  if (snapshot.length === 0) {
    return { gravityFixed: 0, doorsCompleted: 0, attachmentsFixed: 0, detachedRemoved: 0 };
  }

  let minY = Infinity;
  for (const v of snapshot) {
    if (v.y < minY) minY = v.y;
  }

  const filterBox = options.bounds ? parseBoundsInput(options.bounds, "repairPhysics.bounds") : null;
  const inScope = (v: VoxelNode): boolean => {
    if (!filterBox) return true;
    return (
      v.x >= filterBox.min[0] &&
      v.x <= filterBox.max[0] &&
      v.y >= filterBox.min[1] &&
      v.y <= filterBox.max[1] &&
      v.z >= filterBox.min[2] &&
      v.z <= filterBox.max[2]
    );
  };

  const repairGravity = options.repairGravity !== false;
  const repairDoors = options.repairDoors !== false;
  const repairAttachments = options.repairAttachments !== false;
  const maxChainRescue = Math.max(0, Math.min(8, Math.floor(options.maxChainRescue ?? 4)));

  let gravityFixed = 0;
  let doorsCompleted = 0;
  let attachmentsFixed = 0;
  let detachedRemoved = 0;

  // 1. Gravity blocks (concrete powder -> concrete; floating sand/gravel -> sandstone/stone support)
  if (repairGravity) {
    for (const v of snapshot) {
      if (!inScope(v)) continue;
      const current = host.getWorldVoxel(v.x, v.y, v.z);
      if (!current) continue;
      const bare = bareId(current.type);
      if (!isGravityBlock(bare)) continue;
      if (current.y <= minY) continue;

      const below = host.getWorldVoxel(current.x, current.y - 1, current.z);
      if (!isAirOrNonSupport(below)) continue;

      const el = host.getWorldVoxelElement(current.x, current.y, current.z);
      if (bare.endsWith("_concrete_powder")) {
        const solidConcrete = `minecraft:${bare.slice(0, -"_powder".length)}`;
        if (host.isValidMaterial(solidConcrete)) {
          host.placeWorld(current.x, current.y, current.z, solidConcrete, current.state, el);
          gravityFixed++;
          continue;
        }
      }
      if (bare === "sand" || bare === "red_sand") {
        const cap = bare === "red_sand" ? "minecraft:red_sandstone" : "minecraft:sandstone";
        host.placeWorld(current.x, current.y - 1, current.z, cap, undefined, el);
        gravityFixed++;
      } else if (bare === "gravel") {
        host.placeWorld(current.x, current.y - 1, current.z, "minecraft:cobblestone", undefined, el);
        gravityFixed++;
      }
    }
  }

  // 2. Two-block vanilla door integrity (`bottom` <-> `top` pairing)
  if (repairDoors) {
    for (const v of snapshot) {
      if (!inScope(v)) continue;
      const current = host.getWorldVoxel(v.x, v.y, v.z);
      if (!current) continue;
      const bare = bareId(current.type);
      if (!bare.endsWith("_door") || bare.includes("trapdoor")) continue;

      const el = host.getWorldVoxelElement(current.x, current.y, current.z);
      const above = host.getWorldVoxel(current.x, current.y + 1, current.z);
      const below = host.getWorldVoxel(current.x, current.y - 1, current.z);
      const hasSameDoorAbove = above?.type === current.type;
      const hasSameDoorBelow = below?.type === current.type;

      if (hasSameDoorAbove && !hasSameDoorBelow) {
        // Ensure canonical bottom + top states
        if (current.state?.half !== "bottom") {
          host.placeWorld(
            current.x,
            current.y,
            current.z,
            current.type,
            { ...current.state, half: "bottom" },
            el,
          );
        }
        if (above.state?.half !== "top") {
          host.placeWorld(
            above.x,
            above.y,
            above.z,
            above.type,
            { ...current.state, ...above.state, half: "top" },
            el,
          );
        }
        continue;
      }

      if (hasSameDoorBelow) continue;

      const half = current.state?.half ?? "bottom";
      if (half === "bottom") {
        if (!above) {
          const baseState: BlockState = {
            facing: current.state?.facing ?? "south",
            half: "bottom",
            ...(current.state?.hinge ? { hinge: current.state.hinge } : {}),
            ...(current.state?.open !== undefined ? { open: current.state.open } : {}),
          };
          host.placeWorld(current.x, current.y, current.z, current.type, baseState, el);
          host.placeWorld(
            current.x,
            current.y + 1,
            current.z,
            current.type,
            { ...baseState, half: "top" },
            el,
          );
          doorsCompleted++;
        }
      } else {
        // Orphaned `top` door without `bottom`
        if (!below) {
          const topState: BlockState = {
            facing: current.state?.facing ?? "south",
            half: "top",
            ...(current.state?.hinge ? { hinge: current.state.hinge } : {}),
            ...(current.state?.open !== undefined ? { open: current.state.open } : {}),
          };
          host.placeWorld(
            current.x,
            current.y - 1,
            current.z,
            current.type,
            { ...topState, half: "bottom" },
            el,
          );
          doorsCompleted++;
        }
      }
    }
  }

  // 3. Wall-mounted, floor-standing, and ceiling-hung attachments
  if (repairAttachments) {
    for (const v of snapshot) {
      if (!inScope(v)) continue;
      const current = host.getWorldVoxel(v.x, v.y, v.z);
      if (!current) continue;
      const bare = bareId(current.type);
      const el = host.getWorldVoxelElement(current.x, current.y, current.z);

      if (isHorizontalWallMount(bare)) {
        const back = backSupportDelta(current.state?.facing);
        if (back) {
          const sup = host.getWorldVoxel(current.x + back[0], current.y, current.z + back[1]);
          if (!isAirOrNonSupport(sup)) continue;
        }
        // Try re-orienting to an adjacent solid horizontal block
        let reoriented = false;
        for (const cand of HORIZONTAL_SUPPORTS) {
          const sup = host.getWorldVoxel(
            current.x + cand.backDx,
            current.y,
            current.z + cand.backDz,
          );
          if (!isAirOrNonSupport(sup)) {
            host.placeWorld(
              current.x,
              current.y,
              current.z,
              current.type,
              { ...current.state, facing: cand.facing },
              el,
            );
            attachmentsFixed++;
            reoriented = true;
            break;
          }
        }
        if (reoriented) continue;

        // If wall torch has solid floor below, convert to standing torch
        const below = host.getWorldVoxel(current.x, current.y - 1, current.z);
        if (bare.endsWith("wall_torch") && !isAirOrNonSupport(below)) {
          const standing = `minecraft:${bare.replace("wall_torch", "torch")}`;
          if (host.isValidMaterial(standing)) {
            host.placeWorld(current.x, current.y, current.z, standing, undefined, el);
            attachmentsFixed++;
            continue;
          }
        }

        host.placeWorld(current.x, current.y, current.z, "minecraft:air");
        detachedRemoved++;
        continue;
      }

      if (isLanternOrBell(bare) || isHangingSign(bare)) {
        const below = host.getWorldVoxel(current.x, current.y - 1, current.z);
        const above = host.getWorldVoxel(current.x, current.y + 1, current.z);
        if ((!isHangingSign(bare) && !isAirOrNonSupport(below)) || !isAirOrNonSupport(above)) {
          continue;
        }
        // Check if there is a ceiling within `maxChainRescue` blocks above to suspend with chains
        let ceilingDy = -1;
        for (let dy = 2; dy <= maxChainRescue + 1; dy++) {
          const ceil = host.getWorldVoxel(current.x, current.y + dy, current.z);
          if (!isAirOrNonSupport(ceil)) {
            ceilingDy = dy;
            break;
          }
        }
        if (ceilingDy >= 2) {
          for (let dy = 1; dy < ceilingDy; dy++) {
            host.placeWorld(
              current.x,
              current.y + dy,
              current.z,
              "minecraft:chain",
              { axis: "y" },
              el,
            );
          }
          attachmentsFixed++;
        } else if (current.y > minY) {
          host.placeWorld(current.x, current.y, current.z, "minecraft:air");
          detachedRemoved++;
        }
        continue;
      }

      if (isFloorStandingAttachment(bare)) {
        if (current.y <= minY) continue;
        const below = host.getWorldVoxel(current.x, current.y - 1, current.z);
        if (!isAirOrNonSupport(below)) continue;

        // If standing torch has an adjacent wall, convert to wall_torch!
        if (bare === "torch" || bare === "soul_torch" || bare === "redstone_torch") {
          const wallType = `minecraft:${bare.replace("torch", "wall_torch")}`;
          if (host.isValidMaterial(wallType)) {
            let mounted = false;
            for (const cand of HORIZONTAL_SUPPORTS) {
              const sup = host.getWorldVoxel(
                current.x + cand.backDx,
                current.y,
                current.z + cand.backDz,
              );
              if (!isAirOrNonSupport(sup)) {
                host.placeWorld(
                  current.x,
                  current.y,
                  current.z,
                  wallType,
                  { facing: cand.facing },
                  el,
                );
                attachmentsFixed++;
                mounted = true;
                break;
              }
            }
            if (mounted) continue;
          }
        }

        host.placeWorld(current.x, current.y, current.z, "minecraft:air");
        detachedRemoved++;
      }
    }
  }

  return {
    gravityFixed,
    doorsCompleted,
    attachmentsFixed,
    detachedRemoved,
  };
}
