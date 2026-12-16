import type {
  BlockFacing,
  BlockHalf,
  BlockStairShape,
  BlockState,
  BoundingBox,
} from "../../shared/voxel.ts";
import { MaterialRegistry } from "../materials.ts";
import type { Point3 } from "./core.ts";

export type Vec3 = readonly [number, number, number];
export type Vec3Input = Vec3 | Point3;

export type BoundsInput =
  | readonly [Vec3Input, Vec3Input]
  | readonly [number, number, number, number, number, number]
  | BoundingBox
  | { readonly p1: Vec3Input; readonly p2: Vec3Input }
  | { readonly from: Vec3Input; readonly to: Vec3Input }
  | {
      readonly x1: number;
      readonly y1: number;
      readonly z1: number;
      readonly x2: number;
      readonly y2: number;
      readonly z2: number;
    }
  | {
      readonly minX: number;
      readonly minY: number;
      readonly minZ: number;
      readonly maxX: number;
      readonly maxY: number;
      readonly maxZ: number;
    };

function previewValue(val: unknown): string {
  try {
    const s = JSON.stringify(val);
    if (!s) return String(val);
    return s.length > 80 ? `${s.slice(0, 77)}...` : s;
  } catch {
    return String(val);
  }
}

export function isVec3Candidate(input: unknown): input is Vec3Input {
  if (Array.isArray(input)) {
    return (
      input.length === 3 &&
      Number.isFinite(Number(input[0])) &&
      Number.isFinite(Number(input[1])) &&
      Number.isFinite(Number(input[2]))
    );
  }
  if (typeof input === "object" && input !== null) {
    const rec = input as Record<string, unknown>;
    return (
      typeof rec.x === "number" &&
      Number.isFinite(rec.x) &&
      typeof rec.y === "number" &&
      Number.isFinite(rec.y) &&
      typeof rec.z === "number" &&
      Number.isFinite(rec.z)
    );
  }
  return false;
}

export function toVec3(input: Vec3Input): [number, number, number] {
  if (Array.isArray(input)) {
    if (input.length < 3) {
      throw new Error(
        `Expected a 3D point [x, y, z] (3 numbers), received ${input.length}-element array: ${previewValue(input)}.`,
      );
    }
    const x = Number(input[0]);
    const y = Number(input[1]);
    const z = Number(input[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error(`Invalid Vec3 tuple: ${previewValue(input)}.`);
    }
    return [x, y, z];
  }
  const pt = input as Point3;
  if (
    typeof pt !== "object" ||
    pt === null ||
    !Number.isFinite(pt.x) ||
    !Number.isFinite(pt.y) ||
    !Number.isFinite(pt.z)
  ) {
    throw new Error(
      `Expected a 3D point [x, y, z] or { x, y, z }, received: ${previewValue(input)}.`,
    );
  }
  return [pt.x, pt.y, pt.z];
}

/**
 * Parse any common bounding-box format used by LLMs and scripts:
 * - `[[x1, y1, z1], [x2, y2, z2]]` or `[{x,y,z}, {x,y,z}]`
 * - `[x1, y1, z1, x2, y2, z2]` (6-number flat array)
 * - `{ min: [x1,y1,z1], max: [x2,y2,z2] }` (`BoundingBox`)
 * - `{ p1, p2 }` / `{ from, to }`
 * - `{ x1, y1, z1, x2, y2, z2 }` / `{ minX, minY, minZ, maxX, maxY, maxZ }`
 */
export function parseBoundsInput(input: BoundsInput, label = "bounds"): BoundingBox {
  if (Array.isArray(input)) {
    if (
      input.length === 6 &&
      input.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      const nums = input as readonly [number, number, number, number, number, number];
      return {
        min: [
          Math.min(nums[0], nums[3]),
          Math.min(nums[1], nums[4]),
          Math.min(nums[2], nums[5]),
        ],
        max: [
          Math.max(nums[0], nums[3]),
          Math.max(nums[1], nums[4]),
          Math.max(nums[2], nums[5]),
        ],
      };
    }
    if (input.length === 2) {
      const a = toVec3(input[0] as Vec3Input);
      const b = toVec3(input[1] as Vec3Input);
      return {
        min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
        max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      };
    }
    throw new Error(
      `Invalid ${label}: expected [[x1,y1,z1], [x2,y2,z2]], [x1,y1,z1,x2,y2,z2], or { min, max }, received ${previewValue(input)}.`,
    );
  }

  if (typeof input === "object" && input !== null) {
    const rec = input as Record<string, unknown>;
    if ("min" in rec && "max" in rec && rec.min !== undefined && rec.max !== undefined) {
      const a = toVec3(rec.min as Vec3Input);
      const b = toVec3(rec.max as Vec3Input);
      return {
        min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
        max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      };
    }
    if ("p1" in rec && "p2" in rec && rec.p1 !== undefined && rec.p2 !== undefined) {
      const a = toVec3(rec.p1 as Vec3Input);
      const b = toVec3(rec.p2 as Vec3Input);
      return {
        min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
        max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      };
    }
    if ("from" in rec && "to" in rec && rec.from !== undefined && rec.to !== undefined) {
      const a = toVec3(rec.from as Vec3Input);
      const b = toVec3(rec.to as Vec3Input);
      return {
        min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
        max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      };
    }
    if (
      typeof rec.x1 === "number" &&
      typeof rec.y1 === "number" &&
      typeof rec.z1 === "number" &&
      typeof rec.x2 === "number" &&
      typeof rec.y2 === "number" &&
      typeof rec.z2 === "number"
    ) {
      return {
        min: [Math.min(rec.x1, rec.x2), Math.min(rec.y1, rec.y2), Math.min(rec.z1, rec.z2)],
        max: [Math.max(rec.x1, rec.x2), Math.max(rec.y1, rec.y2), Math.max(rec.z1, rec.z2)],
      };
    }
    if (
      typeof rec.minX === "number" &&
      typeof rec.minY === "number" &&
      typeof rec.minZ === "number" &&
      typeof rec.maxX === "number" &&
      typeof rec.maxY === "number" &&
      typeof rec.maxZ === "number"
    ) {
      return {
        min: [
          Math.min(rec.minX, rec.maxX),
          Math.min(rec.minY, rec.maxY),
          Math.min(rec.minZ, rec.maxZ),
        ],
        max: [
          Math.max(rec.minX, rec.maxX),
          Math.max(rec.minY, rec.maxY),
          Math.max(rec.minZ, rec.maxZ),
        ],
      };
    }
  }

  throw new Error(
    `Invalid ${label}: expected [[x1,y1,z1], [x2,y2,z2]], [x1,y1,z1,x2,y2,z2], or { min, max }, received ${previewValue(input)}.`,
  );
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-9) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function add3(a: Vec3, b: Vec3): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a: Vec3, b: Vec3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a: Vec3, s: number): [number, number, number] {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function lerp3(a: Vec3, b: Vec3, t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function len3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function norm3(a: Vec3, fallback: Vec3 = [0, 1, 0]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-8) return [fallback[0], fallback[1], fallback[2]];
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Rotate vector `v` around unit axis `k` by `rad` (Rodrigues' rotation formula). */
export function rotateAroundAxis(v: Vec3, unitAxis: Vec3, rad: number): [number, number, number] {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const kDotV = dot3(unitAxis, v);
  const kCrossV = cross3(unitAxis, v);
  return [
    v[0] * c + kCrossV[0] * s + unitAxis[0] * kDotV * (1 - c),
    v[1] * c + kCrossV[1] * s + unitAxis[1] * kDotV * (1 - c),
    v[2] * c + kCrossV[2] * s + unitAxis[2] * kDotV * (1 - c),
  ];
}

export function expandBBox(bbox: BoundingBox, pad: number): BoundingBox {
  return {
    min: [bbox.min[0] - pad, bbox.min[1] - pad, bbox.min[2] - pad],
    max: [bbox.max[0] + pad, bbox.max[1] + pad, bbox.max[2] + pad],
  };
}

export function unionBBox(a: BoundingBox, b: BoundingBox): BoundingBox {
  return {
    min: [
      Math.min(a.min[0], b.min[0]),
      Math.min(a.min[1], b.min[1]),
      Math.min(a.min[2], b.min[2]),
    ],
    max: [
      Math.max(a.max[0], b.max[0]),
      Math.max(a.max[1], b.max[1]),
      Math.max(a.max[2], b.max[2]),
    ],
  };
}

export function intersectBBox(a: BoundingBox, b: BoundingBox): BoundingBox {
  return {
    min: [
      Math.max(a.min[0], b.min[0]),
      Math.max(a.min[1], b.min[1]),
      Math.max(a.min[2], b.min[2]),
    ],
    max: [
      Math.min(a.max[0], b.max[0]),
      Math.min(a.max[1], b.max[1]),
      Math.min(a.max[2], b.max[2]),
    ],
  };
}

// ---------------- Deterministic C2-Smooth 3D Gradient Perlin Noise ----------------

const GRAD3: ReadonlyArray<Vec3> = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

function hashLattice(ix: number, iy: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function gradDot(
  ix: number,
  iy: number,
  iz: number,
  dx: number,
  dy: number,
  dz: number,
  seed: number,
): number {
  const g = GRAD3[hashLattice(ix, iy, iz, seed) % 12]!;
  return g[0] * dx + g[1] * dy + g[2] * dz;
}

function fadeQuintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Coherent C2-continuous 3D gradient noise in [-1, 1].
 */
export function coherentNoise3D(x: number, y: number, z: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const u = fadeQuintic(fx);
  const v = fadeQuintic(fy);
  const w = fadeQuintic(fz);

  const n000 = gradDot(ix, iy, iz, fx, fy, fz, seed);
  const n100 = gradDot(ix + 1, iy, iz, fx - 1, fy, fz, seed);
  const n010 = gradDot(ix, iy + 1, iz, fx, fy - 1, fz, seed);
  const n110 = gradDot(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz, seed);
  const n001 = gradDot(ix, iy, iz + 1, fx, fy, fz - 1, seed);
  const n101 = gradDot(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1, seed);
  const n011 = gradDot(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1, seed);
  const n111 = gradDot(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1, seed);

  const nx00 = lerp(n000, n100, u);
  const nx10 = lerp(n010, n110, u);
  const nx01 = lerp(n001, n101, u);
  const nx11 = lerp(n011, n111, u);

  const nxy0 = lerp(nx00, nx10, v);
  const nxy1 = lerp(nx01, nx11, v);

  return clamp(lerp(nxy0, nxy1, w), -1, 1);
}

/**
 * Multi-octave fractional Brownian motion (fBm) 3D noise normalized to [-1, 1].
 */
export function fbm3D(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  lacunarity = 2.02,
  gain = 0.5,
  seed = 1337,
): number {
  const count = clamp(Math.floor(octaves), 1, 8);
  let amp = 1.0;
  let freq = 1.0;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < count; i++) {
    sum += amp * coherentNoise3D(x * freq, y * freq, z * freq, seed + i * 101);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm > 0 ? clamp(sum / norm, -1, 1) : 0;
}

// ---------------- Sub-Block Material Variant & Normal Fitting ----------------

export type SubBlockFamily = {
  readonly full: string;
  readonly stairs?: string;
  readonly slab?: string;
};

const EXPLICIT_SUBBLOCK_STEMS: Readonly<Record<string, string>> = {
  smooth_stone: "stone",
  cracked_stone_bricks: "stone_brick",
  chiseled_stone_bricks: "stone_brick",
  cracked_deepslate_bricks: "deepslate_brick",
  cracked_deepslate_tiles: "deepslate_tile",
  chiseled_deepslate: "polished_deepslate",
  cracked_polished_blackstone_bricks: "polished_blackstone_brick",
  chiseled_polished_blackstone: "polished_blackstone",
  quartz_bricks: "quartz",
  quartz_pillar: "quartz",
  chiseled_quartz_block: "quartz",
  cut_sandstone: "sandstone",
  chiseled_sandstone: "sandstone",
  cut_red_sandstone: "red_sandstone",
  chiseled_red_sandstone: "red_sandstone",
  cracked_nether_bricks: "nether_brick",
  chiseled_nether_bricks: "nether_brick",
  copper_block: "cut_copper",
  exposed_copper: "exposed_cut_copper",
  weathered_copper: "weathered_cut_copper",
  oxidized_copper: "oxidized_cut_copper",
  chiseled_copper: "cut_copper",
  exposed_chiseled_copper: "exposed_cut_copper",
  weathered_chiseled_copper: "weathered_cut_copper",
  oxidized_chiseled_copper: "oxidized_cut_copper",
  tuff_bricks: "tuff_brick",
  chiseled_tuff: "polished_tuff",
  chiseled_tuff_bricks: "tuff_brick",
  resin_bricks: "resin_brick",
  chiseled_resin_bricks: "resin_brick",
  calcite: "diorite",
  white_concrete: "smooth_quartz",
  light_gray_concrete: "andesite",
};

/**
 * Resolve matching `_stairs` and `_slab` block IDs for a given full block ID,
 * strictly verified against `isValid` so invalid IDs are never emitted.
 */
export function resolveSubBlockFamily(
  blockId: string,
  isValid?: (id: string) => boolean,
): SubBlockFamily {
  const normalized = MaterialRegistry.normalize(blockId);
  const rawBare = normalized.startsWith("minecraft:")
    ? normalized.slice("minecraft:".length)
    : normalized;

  const isWaxed = rawBare.startsWith("waxed_");
  const bare = isWaxed ? rawBare.slice("waxed_".length) : rawBare;
  const prefix = isWaxed ? "waxed_" : "";

  // If caller already passed a stair or slab, infer stem back to full block.
  const baseBare = bare.endsWith("_stairs")
    ? bare.slice(0, -"_stairs".length)
    : bare.endsWith("_slab")
      ? bare.slice(0, -"_slab".length)
      : bare;

  const candidateStems: string[] = [];
  if (EXPLICIT_SUBBLOCK_STEMS[baseBare]) {
    candidateStems.push(EXPLICIT_SUBBLOCK_STEMS[baseBare]!);
  }
  candidateStems.push(baseBare);
  if (baseBare.endsWith("_planks")) {
    candidateStems.push(baseBare.slice(0, -"_planks".length));
  }
  if (baseBare.endsWith("_wood")) {
    candidateStems.push(baseBare.slice(0, -"_wood".length));
  }
  if (baseBare.endsWith("_log")) {
    const stripped = baseBare.replace(/^stripped_/, "").slice(0, -"_log".length);
    candidateStems.push(stripped);
  }
  if (baseBare.endsWith("_block")) {
    candidateStems.push(baseBare.slice(0, -"_block".length));
  }
  if (baseBare.endsWith("s")) {
    candidateStems.push(baseBare.slice(0, -1));
  }

  const check = (id: string): boolean => (isValid ? isValid(id) : true);

  let stairs: string | undefined;
  let slab: string | undefined;

  // Preserve block-specific slab (e.g. smooth_stone_slab, cut_sandstone_slab) first if valid.
  const directSlab = `minecraft:${prefix}${baseBare}_slab`;
  if (check(directSlab)) {
    slab = directSlab;
  }

  for (const stem of candidateStems) {
    if (!stairs) {
      const st = `minecraft:${prefix}${stem}_stairs`;
      if (check(st)) stairs = st;
      else if (isWaxed && check(`minecraft:${stem}_stairs`)) stairs = `minecraft:${stem}_stairs`;
    }
    if (!slab) {
      const sl = `minecraft:${prefix}${stem}_slab`;
      if (check(sl)) slab = sl;
      else if (isWaxed && check(`minecraft:${stem}_slab`)) slab = `minecraft:${stem}_slab`;
    }
    if (stairs && slab) break;
  }

  return {
    full: normalized,
    ...(stairs ? { stairs } : {}),
    ...(slab ? { slab } : {}),
  };
}

/**
 * Fit an outward unit surface normal `n = (nx, ny, nz)` and signed distance `dist`
 * (`dist <= 0` inside surface) to a full block, directional stair, or half-slab.
 *
 * Minecraft stair convention:
 * - `facing` points toward the full-height back step of the stair (into the solid `-n` side).
 * - `half: "bottom"` has full base at `-Y` (upward-facing slope `ny >= 0`);
 *   `half: "top"` has full base at `+Y` (downward-facing arch/overhang `ny < 0`).
 */
export function fitNormalToSubBlock(
  nx: number,
  ny: number,
  nz: number,
  dist: number,
  family: SubBlockFamily,
): { type: string; state?: BlockState } {
  const horiz = Math.hypot(nx, nz);
  const absY = Math.abs(ny);
  if (horiz < 1e-5 && absY < 1e-5) {
    return { type: family.full };
  }

  const slopeDeg = (Math.atan2(horiz, absY) * 180) / Math.PI;
  const half: BlockHalf = ny >= 0 ? "bottom" : "top";

  if (slopeDeg <= 34 && family.slab && dist > -0.46) {
    return {
      type: family.slab,
      state: { half },
    };
  }

  if (slopeDeg >= 28 && slopeDeg <= 66 && family.stairs && dist > -0.68) {
    let facing: BlockFacing;
    if (Math.abs(nx) >= Math.abs(nz)) {
      facing = nx > 0 ? "west" : "east";
    } else {
      facing = nz > 0 ? "north" : "south";
    }
    return {
      type: family.stairs,
      state: { facing, half, shape: "straight" },
    };
  }

  return { type: family.full };
}

type HorizontalFacing = "north" | "east" | "south" | "west";

function isHorizontalFacing(f: BlockFacing | undefined): f is HorizontalFacing {
  return f === "north" || f === "east" || f === "south" || f === "west";
}

function facingDelta(f: HorizontalFacing): readonly [number, number] {
  switch (f) {
    case "north":
      return [0, -1];
    case "east":
      return [1, 0];
    case "south":
      return [0, 1];
    case "west":
      return [-1, 0];
  }
}

function rotateCCW(f: HorizontalFacing): HorizontalFacing {
  switch (f) {
    case "north":
      return "west";
    case "west":
      return "south";
    case "south":
      return "east";
    case "east":
      return "north";
  }
}

function rotateCW(f: HorizontalFacing): HorizontalFacing {
  switch (f) {
    case "north":
      return "east";
    case "east":
      return "south";
    case "south":
      return "west";
    case "west":
      return "north";
  }
}

export type StairNeighborLookup = (
  x: number,
  y: number,
  z: number,
) => { isStair: boolean; facing?: BlockFacing; half?: BlockHalf } | undefined;

/**
 * Exact vanilla Minecraft stair corner shape resolver (`straight`, `inner_left`,
 * `inner_right`, `outer_left`, `outer_right`) so diagonal & hipped slopes stitch cleanly.
 */
export function computeStairCornerShape(
  x: number,
  y: number,
  z: number,
  facing: BlockFacing | undefined,
  half: BlockHalf | undefined,
  lookup: StairNeighborLookup,
): BlockStairShape {
  if (!isHorizontalFacing(facing)) return "straight";
  const myHalf: BlockHalf = half ?? "bottom";
  const [dx, dz] = facingDelta(facing);

  const isSameOrientation = (nx: number, nz: number): boolean => {
    const n = lookup(nx, y, nz);
    return Boolean(n?.isStair && n.facing === facing && (n.half ?? "bottom") === myHalf);
  };

  // 1. Check block behind (in `facing` direction) for outer corner
  const back = lookup(x + dx, y, z + dz);
  if (back?.isStair && (back.half ?? "bottom") === myHalf && isHorizontalFacing(back.facing)) {
    const ccw = rotateCCW(facing);
    const cw = rotateCW(facing);
    if (back.facing === ccw) {
      const [sdx, sdz] = facingDelta(cw);
      if (!isSameOrientation(x + sdx, z + sdz)) return "outer_left";
    } else if (back.facing === cw) {
      const [sdx, sdz] = facingDelta(ccw);
      if (!isSameOrientation(x + sdx, z + sdz)) return "outer_right";
    }
  }

  // 2. Check block in front (opposite `facing` direction) for inner corner
  const front = lookup(x - dx, y, z - dz);
  if (front?.isStair && (front.half ?? "bottom") === myHalf && isHorizontalFacing(front.facing)) {
    const ccw = rotateCCW(facing);
    const cw = rotateCW(facing);
    if (front.facing === ccw) {
      const [sdx, sdz] = facingDelta(ccw);
      if (!isSameOrientation(x + sdx, z + sdz)) return "inner_left";
    } else if (front.facing === cw) {
      const [sdx, sdz] = facingDelta(cw);
      if (!isSameOrientation(x + sdx, z + sdz)) return "inner_right";
    }
  }

  return "straight";
}
