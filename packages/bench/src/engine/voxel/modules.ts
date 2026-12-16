import type {
  BlockFacing,
  BlockState,
  BoundingBox,
  VoxelModule,
  VoxelModuleRotation,
  VoxelModuleTransform,
  VoxelSceneDocState,
  VoxelSceneEntry,
  VoxelStats,
} from "../shared/voxel.ts";
import type { VoxelSandbox } from "./sandbox.ts";

const HORIZONTAL_FACINGS: readonly BlockFacing[] = ["north", "east", "south", "west"];

export function normalizeModuleId(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!normalized) {
    throw new Error("moduleId must be a non-empty identifier (e.g. 'gate', 'teaching_building').");
  }
  return normalized;
}

export function normalizeRotationY(value: number | undefined): VoxelModuleRotation {
  if (value === undefined) return 0;
  const mod = ((Math.round(value) % 360) + 360) % 360;
  if (mod === 0 || mod === 90 || mod === 180 || mod === 270) return mod;
  throw new Error(`rotationY must be 0, 90, 180, or 270 (received ${value}).`);
}

export function normalizeOffset(
  offset: readonly number[] | undefined,
  fallback: readonly [number, number, number] = [0, 0, 0],
): [number, number, number] {
  if (!offset) return [fallback[0], fallback[1], fallback[2]];
  if (offset.length !== 3 || offset.some((n) => !Number.isFinite(n))) {
    throw new Error("offset must be a 3-element finite numeric tuple [x, y, z].");
  }
  return [Math.floor(offset[0]!), Math.floor(offset[1]!), Math.floor(offset[2]!)];
}

function rotateFacingY(facing: BlockFacing, rotationY: VoxelModuleRotation): BlockFacing {
  if (rotationY === 0) return facing;
  const idx = HORIZONTAL_FACINGS.indexOf(facing);
  if (idx < 0) return facing;
  const step = rotationY / 90;
  return HORIZONTAL_FACINGS[(idx + step) % 4]!;
}

function rotatePointY(
  x: number,
  y: number,
  z: number,
  rotationY: VoxelModuleRotation,
): readonly [number, number, number] {
  switch (rotationY) {
    case 90:
      return [-z, y, x];
    case 180:
      return [-x, y, -z];
    case 270:
      return [z, y, -x];
    default:
      return [x, y, z];
  }
}

export function transformModuleEntries(
  localEntries: readonly VoxelSceneEntry[],
  moduleId: string,
  transform: VoxelModuleTransform,
): { entries: VoxelSceneEntry[]; worldBBox: BoundingBox } {
  const [ox, oy, oz] = transform.offset;
  const rotationY = transform.rotationY ?? 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const out: VoxelSceneEntry[] = new Array(localEntries.length);
  for (let i = 0; i < localEntries.length; i++) {
    const entry = localEntries[i]!;
    const [rx, ry, rz] = rotatePointY(entry.x, entry.y, entry.z, rotationY);
    const wx = rx + ox;
    const wy = ry + oy;
    const wz = rz + oz;

    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wz < minZ) minZ = wz;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
    if (wz > maxZ) maxZ = wz;

    const element =
      !entry.element || entry.element === "default" || entry.element === moduleId
        ? moduleId
        : entry.element.startsWith(`${moduleId}/`)
          ? entry.element
          : `${moduleId}/${entry.element}`;

    let state: BlockState | undefined;
    if (entry.state) {
      const rotatedAxis =
        entry.state.axis && (rotationY === 90 || rotationY === 270)
          ? entry.state.axis === "x"
            ? ("z" as const)
            : entry.state.axis === "z"
              ? ("x" as const)
              : entry.state.axis
          : entry.state.axis;
      state = {
        ...entry.state,
        ...(entry.state.facing ? { facing: rotateFacingY(entry.state.facing, rotationY) } : {}),
        ...(rotatedAxis ? { axis: rotatedAxis } : {}),
      };
    }

    out[i] = state
      ? { x: wx, y: wy, z: wz, type: entry.type, element, state }
      : { x: wx, y: wy, z: wz, type: entry.type, element };
  }

  const worldBBox: BoundingBox =
    out.length === 0
      ? { min: [ox, oy, oz], max: [ox, oy, oz] }
      : { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };

  return { entries: out, worldBBox };
}

export function compileVoxelModule(
  sandbox: VoxelSandbox,
  moduleId: string,
  script: string,
  transform: VoxelModuleTransform,
  meta: { name?: string; description?: string; updatedAt: number },
): {
  module: VoxelModule;
  worldEntries: VoxelSceneEntry[];
  stats: VoxelStats;
  logs: string[];
} {
  const result = sandbox.execute(script, []);
  const transformed = transformModuleEntries(result.entries, moduleId, transform);
  const module: VoxelModule = {
    id: moduleId,
    name: meta.name?.trim() || moduleId,
    ...(meta.description?.trim() ? { description: meta.description.trim() } : {}),
    script: result.rawScript,
    transform: {
      offset: [transform.offset[0], transform.offset[1], transform.offset[2]],
      ...(transform.rotationY ? { rotationY: transform.rotationY } : {}),
    },
    voxelCount: transformed.entries.length,
    localBBox: result.bbox,
    worldBBox: transformed.worldBBox,
    updatedAt: meta.updatedAt,
  };
  return {
    module,
    worldEntries: transformed.entries,
    stats: result.stats,
    logs: result.logs,
  };
}

export function cloneModulesMap(
  modules: Readonly<Record<string, VoxelModule>> | undefined,
): Record<string, VoxelModule> | undefined {
  if (!modules) return undefined;
  const copy: Record<string, VoxelModule> = {};
  for (const [id, mod] of Object.entries(modules)) {
    copy[id] = {
      ...mod,
      transform: {
        offset: [mod.transform.offset[0], mod.transform.offset[1], mod.transform.offset[2]],
        ...(mod.transform.rotationY ? { rotationY: mod.transform.rotationY } : {}),
      },
      localBBox: {
        min: [mod.localBBox.min[0], mod.localBBox.min[1], mod.localBBox.min[2]],
        max: [mod.localBBox.max[0], mod.localBBox.max[1], mod.localBBox.max[2]],
      },
      worldBBox: {
        min: [mod.worldBBox.min[0], mod.worldBBox.min[1], mod.worldBBox.min[2]],
        max: [mod.worldBBox.max[0], mod.worldBBox.max[1], mod.worldBBox.max[2]],
      },
    };
  }
  return copy;
}

/**
 * Ensure every registered module in `doc.modules` has compiled `worldEntries` in `doc.moduleEntries`.
 * Lazily recompiles any missing module (e.g., right after `voxel_undo` restores lightweight scripts).
 */
export function ensureModuleEntriesHydrated(
  doc: VoxelSceneDocState,
  sandbox: VoxelSandbox,
): Record<string, VoxelSceneEntry[]> {
  const modules = doc.modules ?? {};
  const order = doc.moduleOrder ?? Object.keys(modules);
  const compiled: Record<string, VoxelSceneEntry[]> = { ...(doc.moduleEntries ?? {}) };

  for (const id of order) {
    const mod = modules[id];
    if (!mod) continue;
    if (!compiled[id]) {
      const rebuilt = compileVoxelModule(sandbox, id, mod.script, mod.transform, {
        name: mod.name,
        description: mod.description,
        updatedAt: mod.updatedAt,
      });
      compiled[id] = rebuilt.worldEntries;
    }
  }
  return compiled;
}

export function assembleSceneEntries(
  baseEntries: readonly VoxelSceneEntry[],
  moduleOrder: readonly string[],
  moduleEntries: Readonly<Record<string, readonly VoxelSceneEntry[]>>,
): VoxelSceneEntry[] {
  const world = new Map<string, VoxelSceneEntry>();
  for (const entry of baseEntries) {
    world.set(`${entry.x},${entry.y},${entry.z}`, entry);
  }
  for (const id of moduleOrder) {
    const list = moduleEntries[id];
    if (!list) continue;
    for (const entry of list) {
      world.set(`${entry.x},${entry.y},${entry.z}`, entry);
    }
  }
  return Array.from(world.values());
}
