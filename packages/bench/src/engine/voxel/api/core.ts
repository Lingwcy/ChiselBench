import type {
  BlockAxis,
  BlockFacing,
  BlockHalf,
  BlockHinge,
  BlockStairShape,
  BlockState,
  BoundingBox,
  CanvasElement,
  CanvasSnapshot,
  VoxelNode,
  VoxelSceneEntry,
} from "../../shared/voxel.ts";
import { MaterialRegistry } from "../materials.ts";

export type Point3 = { x: number; y: number; z: number };
export type PointInput = Point3 | readonly [number, number, number];
export type Axis3 = "x" | "y" | "z";
export type Plane3 = "xy" | "xz" | "yz";
export type RepeatCallback = (
  x: number,
  y: number,
  z: number,
  indexA: number,
  indexB?: number,
) => void;

export type VoxelSandboxConfig = {
  readonly maxVoxels: number;
  readonly maxRange: number;
  readonly maxFillVolume: number;
  readonly validator?: (id: string) => boolean;
  readonly suggestMaterial?: (id: string) => string[];
};

export const DEFAULT_VOXEL_CONFIG: VoxelSandboxConfig = {
  maxVoxels: 200_000,
  maxRange: 512,
  maxFillVolume: 100_000,
};

export function isPointObject(value: unknown): value is Point3 {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.x === "number" &&
    Number.isFinite(record.x) &&
    typeof record.y === "number" &&
    Number.isFinite(record.y) &&
    typeof record.z === "number" &&
    Number.isFinite(record.z)
  );
}

export function isPointTuple(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1]) &&
    typeof value[2] === "number" &&
    Number.isFinite(value[2])
  );
}

export function toPoint3(value: PointInput, label = "point"): Point3 {
  if (isPointTuple(value)) {
    return { x: value[0], y: value[1], z: value[2] };
  }
  if (isPointObject(value)) {
    return { x: value.x, y: value.y, z: value.z };
  }
  let preview = String(value);
  try {
    preview = JSON.stringify(value) ?? preview;
  } catch {
    // ignore
  }
  throw new Error(`Expected ${label} as [x, y, z] or { x, y, z }, received: ${preview}.`);
}

export function isBlockStateObject(value: unknown): value is BlockState {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !("x" in value)
  );
}

const VALID_FACINGS = new Set<BlockFacing>(["north", "south", "east", "west", "up", "down"]);
const VALID_SHAPES = new Set<BlockStairShape>([
  "straight",
  "inner_left",
  "inner_right",
  "outer_left",
  "outer_right",
]);
const VALID_AXES = new Set<BlockAxis>(["x", "y", "z"]);

/**
 * Parse optional WorldEdit / Minecraft command bracket state syntax e.g.
 * `"deepslate_tile_stairs[facing=east,half=top]"` and merge with `explicitState`.
 */
export function extractInlineBlockState(
  rawType: string,
  explicitState?: BlockState,
): BlockState | undefined {
  const openIdx = rawType.indexOf("[");
  const closeIdx = rawType.lastIndexOf("]");
  if (openIdx < 0 || closeIdx <= openIdx) return explicitState;

  const parsed: BlockState = {};
  const body = rawType.slice(openIdx + 1, closeIdx);
  for (const pair of body.split(",")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq).trim().toLowerCase();
    const v = pair.slice(eq + 1).trim().toLowerCase();
    if (k === "facing" && VALID_FACINGS.has(v as BlockFacing)) {
      parsed.facing = v as BlockFacing;
    } else if (k === "half" || k === "type") {
      if (v === "top" || v === "upper") parsed.half = "top";
      else if (v === "bottom" || v === "lower") parsed.half = "bottom";
    } else if (k === "shape" && VALID_SHAPES.has(v as BlockStairShape)) {
      parsed.shape = v as BlockStairShape;
    } else if (k === "axis" && VALID_AXES.has(v as BlockAxis)) {
      parsed.axis = v as BlockAxis;
    } else if (k === "hinge" && (v === "left" || v === "right")) {
      parsed.hinge = v as BlockHinge;
    } else if (k === "waterlogged") {
      parsed.waterlogged = v === "true";
    } else if (k === "open") {
      parsed.open = v === "true";
    } else if (k === "powered" || k === "lit") {
      parsed.powered = v === "true";
    }
  }

  return explicitState ? { ...parsed, ...explicitState } : parsed;
}

function cloneBlockState(state: BlockState | undefined): BlockState | undefined {
  if (!state) return undefined;
  const copy: BlockState = {};
  if (state.facing !== undefined) copy.facing = state.facing;
  if (state.half !== undefined) copy.half = state.half;
  if (state.shape !== undefined) copy.shape = state.shape;
  if (state.axis !== undefined) copy.axis = state.axis;
  if (state.hinge !== undefined) copy.hinge = state.hinge;
  if (state.waterlogged !== undefined) copy.waterlogged = state.waterlogged;
  if (state.open !== undefined) copy.open = state.open;
  if (state.powered !== undefined) copy.powered = state.powered;
  return Object.keys(copy).length > 0 ? copy : undefined;
}

export function formatArgsPreview(args: readonly unknown[]): string {
  try {
    const parts = args.slice(0, 10).map((a) => {
      const s = JSON.stringify(a);
      return s && s.length > 36 ? `${s.slice(0, 33)}...` : String(s);
    });
    if (args.length > 10) parts.push(`...+${args.length - 10} more`);
    return `(${parts.join(", ")})`;
  } catch {
    return `(${args.length} args)`;
  }
}

/**
 * VoxelCore: Foundation of the Minecraft voxel engine.
 * Manages world voxel state, named elements, local coordinate offsets,
 * strict coordinate/material validation, and hydration/serialization.
 */
export class VoxelCore {
  protected voxels: Map<string, VoxelNode> = new Map();
  protected elements: Map<string, Set<string>> = new Map();
  protected voxelKeyToElementName: Map<string, string> = new Map();
  protected currentElementName = "default";
  protected readonly config: VoxelSandboxConfig;
  protected offset: Point3 = { x: 0, y: 0, z: 0 };
  protected uniqueBlockTypes: Map<string, number> = new Map();

  constructor(config: Partial<VoxelSandboxConfig> = {}) {
    this.config = { ...DEFAULT_VOXEL_CONFIG, ...config };
    this.elements.set(this.currentElementName, new Set());
  }

  /**
   * Hydrate the engine from persisted durable scene entries so multi-turn
   * edits (erase, drawWindow, copyRegion, replaceMaterial) operate on the full build.
   */
  public hydrate(entries: readonly VoxelSceneEntry[]): void {
    this.clear();
    for (const entry of entries) {
      const x = Math.floor(entry.x);
      const y = Math.floor(entry.y);
      const z = Math.floor(entry.z);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const type = this.normalizeMaterial(entry.type);
      if (!type) continue;
      const element = entry.element || "default";
      if (!this.elements.has(element)) this.elements.set(element, new Set());
      const key = this.getKey(x, y, z);
      const existing = this.voxels.get(key);
      if (existing) {
        this.decrementTypeCount(existing.type);
        this.removeVoxelFromElements(key);
      }
      const state = cloneBlockState(entry.state);
      const node: VoxelNode = state ? { x, y, z, type, state } : { x, y, z, type };
      this.voxels.set(key, node);
      this.elements.get(element)!.add(key);
      this.voxelKeyToElementName.set(key, element);
      this.uniqueBlockTypes.set(type, (this.uniqueBlockTypes.get(type) ?? 0) + 1);
    }
  }

  /** Export current state as JSON-serializable entries for durable persistence. */
  public exportEntries(): VoxelSceneEntry[] {
    const out: VoxelSceneEntry[] = [];
    for (const [key, node] of this.voxels.entries()) {
      const element = this.voxelKeyToElementName.get(key) ?? "default";
      out.push(
        node.state
          ? {
              x: node.x,
              y: node.y,
              z: node.z,
              type: node.type,
              element,
              state: cloneBlockState(node.state),
            }
          : { x: node.x, y: node.y, z: node.z, type: node.type, element },
      );
    }
    return out;
  }

  public clear(): void {
    this.voxels.clear();
    this.elements.clear();
    this.voxelKeyToElementName.clear();
    this.uniqueBlockTypes.clear();
    this.offset = { x: 0, y: 0, z: 0 };
    this.currentElementName = "default";
    this.elements.set(this.currentElementName, new Set());
  }

  public setOffset(...args: unknown[]): void {
    const pt = this.parsePoint(args, 0);
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Number.isFinite(pt.z)) {
      throw new Error(
        `setOffset() requires finite coordinates (x, y, z), [x, y, z], or {x, y, z} — received ${formatArgsPreview(args)}.`,
      );
    }
    this.offset = { x: Math.floor(pt.x), y: Math.floor(pt.y), z: Math.floor(pt.z) };
  }

  public resetOffset(): void {
    this.offset = { x: 0, y: 0, z: 0 };
  }

  public setElementName(name: string): void {
    const normalized =
      typeof name === "string" && name.trim().length > 0 ? name.trim() : "default";
    this.currentElementName = normalized;
    if (!this.elements.has(this.currentElementName)) {
      this.elements.set(this.currentElementName, new Set());
    }
  }

  public getBlock(...args: unknown[]): VoxelNode | undefined {
    const pt = this.parsePoint(args, 0);
    if (!pt) {
      throw new Error(
        `getBlock() requires coordinates (x, y, z), [x, y, z], or {x, y, z} — received ${formatArgsPreview(args)}.`,
      );
    }
    const wx = Math.floor(pt.x + this.offset.x);
    const wy = Math.floor(pt.y + this.offset.y);
    const wz = Math.floor(pt.z + this.offset.z);
    const node = this.voxels.get(this.getKey(wx, wy, wz));
    if (!node) return undefined;
    return node.state ? { ...node, state: cloneBlockState(node.state) } : { ...node };
  }

  protected getKey(x: number, y: number, z: number): string {
    return `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
  }

  protected normalizeMaterial(type: string): string {
    return MaterialRegistry.normalize(type);
  }

  protected validateMaterial(type: string): string {
    const normalizedType = this.normalizeMaterial(type);
    if (!normalizedType) {
      throw new Error("Material ID must be a non-empty string.");
    }
    if (this.config.validator && !this.config.validator(normalizedType)) {
      const suggestions = this.config.suggestMaterial?.(normalizedType) ?? [];
      const hint =
        suggestions.length > 0 ? ` Did you mean: ${suggestions.join(", ")}?` : "";
      throw new Error(
        `Material Error: "${normalizedType}" is not a valid Minecraft block ID.${hint}`,
      );
    }
    return normalizedType;
  }

  /**
   * Parse a 3D point starting at `startIdx` from `args`, supporting all three idioms:
   *  1. `[x, y, z]` tuple -> `nextIndex = startIdx + 1`
   *  2. `{ x, y, z }` object -> `nextIndex = startIdx + 1`
   *  3. `x, y, z` numeric arguments -> `nextIndex = startIdx + 3`
   */
  protected parsePoint(
    args: readonly unknown[],
    startIdx = 0,
  ): { x: number; y: number; z: number; nextIndex: number } | null {
    if (startIdx >= args.length) return null;
    const val = args[startIdx];
    if (isPointTuple(val)) {
      return { x: val[0], y: val[1], z: val[2], nextIndex: startIdx + 1 };
    }
    if (isPointObject(val)) {
      return { x: val.x, y: val.y, z: val.z, nextIndex: startIdx + 1 };
    }
    if (
      typeof val === "number" &&
      Number.isFinite(val) &&
      typeof args[startIdx + 1] === "number" &&
      Number.isFinite(args[startIdx + 1] as number) &&
      typeof args[startIdx + 2] === "number" &&
      Number.isFinite(args[startIdx + 2] as number)
    ) {
      return {
        x: val,
        y: args[startIdx + 1] as number,
        z: args[startIdx + 2] as number,
        nextIndex: startIdx + 3,
      };
    }
    return null;
  }

  protected ensureWithinLimits(x: number, y: number, z: number, key?: string): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error(`Invalid non-finite coordinates: (${x}, ${y}, ${z}).`);
    }
    if (
      Math.abs(x) > this.config.maxRange ||
      Math.abs(y) > this.config.maxRange ||
      Math.abs(z) > this.config.maxRange
    ) {
      throw new Error(
        `Coordinates (${x}, ${y}, ${z}) exceed allowed range [-${this.config.maxRange}, ${this.config.maxRange}].`,
      );
    }
    if (key && !this.voxels.has(key) && this.voxels.size >= this.config.maxVoxels) {
      throw new Error(`Voxel limit (${this.config.maxVoxels}) reached.`);
    }
  }

  private decrementTypeCount(type: string): void {
    const count = this.uniqueBlockTypes.get(type) ?? 0;
    if (count <= 1) this.uniqueBlockTypes.delete(type);
    else this.uniqueBlockTypes.set(type, count - 1);
  }

  protected removeVoxelFromElements(key: string): void {
    const elName = this.voxelKeyToElementName.get(key);
    if (elName) {
      this.elements.get(elName)?.delete(key);
      this.voxelKeyToElementName.delete(key);
    }
  }

  protected placeWorldBlock(
    wx: number,
    wy: number,
    wz: number,
    normalizedType: string,
    state?: BlockState,
    elementName?: string,
  ): void {
    const x = Math.floor(wx);
    const y = Math.floor(wy);
    const z = Math.floor(wz);
    const key = this.getKey(x, y, z);

    // Placing `minecraft:air` acts as an explicit erase (matches vanilla `/setblock ... air`).
    if (normalizedType === "minecraft:air") {
      const oldVoxel = this.voxels.get(key);
      if (oldVoxel) {
        this.decrementTypeCount(oldVoxel.type);
        this.voxels.delete(key);
        this.removeVoxelFromElements(key);
      }
      return;
    }

    this.ensureWithinLimits(x, y, z, key);

    const oldVoxel = this.voxels.get(key);
    if (oldVoxel) {
      this.decrementTypeCount(oldVoxel.type);
      this.removeVoxelFromElements(key);
    }

    const targetElement = elementName ?? this.currentElementName;
    if (!this.elements.has(targetElement)) {
      this.elements.set(targetElement, new Set());
    }

    const copiedState = cloneBlockState(state);
    const voxel: VoxelNode = copiedState
      ? { x, y, z, type: normalizedType, state: copiedState }
      : { x, y, z, type: normalizedType };
    this.voxels.set(key, voxel);
    this.elements.get(targetElement)!.add(key);
    this.voxelKeyToElementName.set(key, targetElement);
    this.uniqueBlockTypes.set(
      normalizedType,
      (this.uniqueBlockTypes.get(normalizedType) ?? 0) + 1,
    );
  }

  /**
   * Place a single block at local coordinates (offset-adjusted).
   * Supports `placeBlock(x, y, z, type, state?)`, `placeBlock([x, y, z], type, state?)`,
   * and `placeBlock({x, y, z}, type, state?)`.
   */
  public placeBlock(...args: unknown[]): void {
    const pt = this.parsePoint(args, 0);
    if (!pt) {
      throw new Error(
        `placeBlock() requires coordinates (x, y, z), [x, y, z], or {x, y, z} — received ${formatArgsPreview(args)}.`,
      );
    }
    const rawType = args[pt.nextIndex];
    if (typeof rawType !== "string" || rawType.trim().length === 0) {
      throw new Error(
        `placeBlock() requires a non-empty block material ID — received ${formatArgsPreview(args)}.`,
      );
    }
    const rawState = args[pt.nextIndex + 1];
    const explicitState = isBlockStateObject(rawState) ? rawState : undefined;
    const state = extractInlineBlockState(rawType, explicitState);
    const normalizedType = this.validateMaterial(rawType);

    this.placeWorldBlock(
      pt.x + this.offset.x,
      pt.y + this.offset.y,
      pt.z + this.offset.z,
      normalizedType,
      state,
    );
  }

  /**
   * Erase a single block at local coordinates (offset-adjusted).
   * Supports `erase(x, y, z)`, `erase([x, y, z])`, and `erase({x, y, z})`.
   */
  public erase(...args: unknown[]): void {
    const pt = this.parsePoint(args, 0);
    if (!pt) return;
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Number.isFinite(pt.z)) return;
    const x = Math.floor(pt.x + this.offset.x);
    const y = Math.floor(pt.y + this.offset.y);
    const z = Math.floor(pt.z + this.offset.z);
    const key = this.getKey(x, y, z);

    const oldVoxel = this.voxels.get(key);
    if (oldVoxel) {
      this.decrementTypeCount(oldVoxel.type);
      this.voxels.delete(key);
      this.removeVoxelFromElements(key);
    }
  }

  public getVoxelBuffer(): VoxelNode[] {
    return Array.from(this.voxels.values());
  }

  public getObservationSpace(): CanvasSnapshot {
    const els: CanvasElement[] = [];
    let wMinX = Infinity;
    let wMinY = Infinity;
    let wMinZ = Infinity;
    let wMaxX = -Infinity;
    let wMaxY = -Infinity;
    let wMaxZ = -Infinity;

    for (const [name, keys] of this.elements.entries()) {
      if (keys.size === 0) continue;
      let eMinX = Infinity;
      let eMinY = Infinity;
      let eMinZ = Infinity;
      let eMaxX = -Infinity;
      let eMaxY = -Infinity;
      let eMaxZ = -Infinity;
      const materials = new Set<string>();
      for (const key of keys) {
        const v = this.voxels.get(key);
        if (!v) continue;
        materials.add(v.type);
        if (v.x < eMinX) eMinX = v.x;
        if (v.y < eMinY) eMinY = v.y;
        if (v.z < eMinZ) eMinZ = v.z;
        if (v.x > eMaxX) eMaxX = v.x;
        if (v.y > eMaxY) eMaxY = v.y;
        if (v.z > eMaxZ) eMaxZ = v.z;
        if (v.x < wMinX) wMinX = v.x;
        if (v.y < wMinY) wMinY = v.y;
        if (v.z < wMinZ) wMinZ = v.z;
        if (v.x > wMaxX) wMaxX = v.x;
        if (v.y > wMaxY) wMaxY = v.y;
        if (v.z > wMaxZ) wMaxZ = v.z;
      }
      els.push({
        id: name,
        name,
        bbox: { min: [eMinX, eMinY, eMinZ], max: [eMaxX, eMaxY, eMaxZ] },
        voxelCount: keys.size,
        materials: Array.from(materials).sort(),
      });
    }

    const worldBBox: BoundingBox =
      this.voxels.size === 0
        ? { min: [0, 0, 0], max: [0, 0, 0] }
        : { min: [wMinX, wMinY, wMinZ], max: [wMaxX, wMaxY, wMaxZ] };

    return {
      elements: els,
      totalVoxels: this.voxels.size,
      worldBBox,
    };
  }

  public getStats(): { voxelCount: number; uniqueBlockTypes: number } {
    return { voxelCount: this.voxels.size, uniqueBlockTypes: this.uniqueBlockTypes.size };
  }

  public noise(x: number, y: number, z = 0): number {
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 43.712) * 43758.5453123;
    return (n - Math.floor(n)) * 2 - 1;
  }
}
