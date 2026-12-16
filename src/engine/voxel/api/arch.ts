import type {
  BlockFacing,
  BlockHalf,
  BlockHinge,
  BlockState,
} from "../../shared/voxel.ts";
import { sampleCentripetalCatmullRom } from "./curves.ts";
import {
  clamp,
  computeStairCornerShape,
  fitNormalToSubBlock,
  isVec3Candidate,
  lerp,
  parseBoundsInput,
  resolveSubBlockFamily,
  smoothstep,
  toVec3,
  type BoundsInput,
  type SubBlockFamily,
  type Vec3Input,
} from "./math3d.ts";
import { runPhysicsRepairPass, type PhysicsRepairOptions, type PhysicsRepairReport } from "./physics.ts";
import type { VoxelKernelHost } from "./shading.ts";

export type HorizontalFacing = "north" | "south" | "east" | "west";

export type Point2D = readonly [number, number];
export type Point2Input =
  | readonly [number, number]
  | { readonly x: number; readonly z: number }
  | Vec3Input;

export type RoofStyle =
  | "gable"
  | "hip"
  | "chinese_curved"
  | "mansard"
  | "gambrel"
  | "dome"
  | "vault";

export type RoofOptions = {
  /** 2D footprint polygon `[[x, z], ...]` (supports rectangles, L-shapes, T-shapes, U-courtyards, octagons). */
  readonly footprint?: ReadonlyArray<Point2Input>;
  /** Rectangular shorthand `[[x1, y, z1], [x2, y, z2]]` when `footprint` is omitted. */
  readonly bounds?: BoundsInput;
  /** Wall top / eaves Y coordinate (inferred from `bounds.min[1]` when `bounds` is provided). */
  readonly baseY?: number;
  readonly style?: RoofStyle;
  /** Primary roof tile material (e.g. `"deepslate_tiles"`, `"dark_prismarine"`, `"bricks"`). */
  readonly material: string;
  /** Optional eave, verge & ridge trim material (e.g. `"spruce_planks"`, `"polished_blackstone_bricks"`). */
  readonly trimMaterial?: string;
  /** Optional gable end-wall fill material (defaults to `"stone_bricks"` or `trimMaterial`). */
  readonly gableMaterial?: string;
  /** Explicit apex rise in blocks above `baseY` (overrides `slope` when specified). */
  readonly height?: number;
  /** Pitch ratio `rise / run` (default 0.75 for gable/hip, 0.85 for chinese_curved). */
  readonly slope?: number;
  /** Eave overhang in blocks outside the wall footprint (default 1). */
  readonly overhang?: number;
  /** Ridge axis for `gable`, `gambrel`, and `vault` (`"auto"` aligns ridge along the longer horizontal axis). */
  readonly ridgeAxis?: "auto" | "x" | "z";
  /** Corner upturn lift in blocks for `chinese_curved` flying eaves (`飞檐翘角`, default 1.75). */
  readonly eaveLift?: number;
  /** Build a hollow roof shell rather than solid attic mass (default true). */
  readonly hollow?: boolean;
  /** Shell thickness in blocks when `hollow` is true (default 1). */
  readonly shellThickness?: number;
  /** Fit directional `_stairs` (with corner stitching) and `_slab` blocks (default true). */
  readonly fitSubBlocks?: boolean;
  /** Sub-element group name (defaults to `"roof"` so 1-click Hide Roof works automatically). */
  readonly element?: string;
};

export type TurretRoofOptions = {
  /** Base center `[x, y, z]` when `points` is omitted. */
  readonly base?: Vec3Input;
  /** Optional explicit 3D curved spine control points `[[x, y, z], ...]` from base to finial tip. */
  readonly points?: ReadonlyArray<Vec3Input>;
  /** Base radius (excluding overhang, default 5). */
  readonly radius?: number;
  /** Total height when `points` is omitted (default `radius * 2.4`). */
  readonly height?: number;
  /** Optional whimsical bend `[dx, dz]` at the tip when `points` is omitted (e.g. `[3, -2]` witch-hat curl). */
  readonly bendOffset?: readonly [number, number];
  readonly shape?: "circle" | "octagon" | "square" | "star_gable";
  readonly material: string;
  readonly trimMaterial?: string;
  readonly overhang?: number;
  /** Concave taper exponent (> 1 produces witch-hat / pagoda flare, default 1.35). */
  readonly concavity?: number;
  readonly fitSubBlocks?: boolean;
  readonly hollow?: boolean;
  readonly element?: string;
};

export type FacadeBayKind = "corner" | "pilaster" | "window" | "door" | "wall" | "arch_window";

export type FacadeFloorSpec = {
  readonly height: number;
  readonly bays?: ReadonlyArray<FacadeBayKind>;
  readonly windowHeight?: number;
  readonly wallMaterial?: string;
  readonly hasStringcourse?: boolean;
  readonly hasShutters?: boolean;
  readonly hasPlanter?: boolean;
};

export type FacadeOptions = {
  /** Wall start corner `[x1, baseY, z1]`. */
  readonly from: Vec3Input;
  /** Wall end corner `[x2, baseY, z2]` (must share X or Z with `from`). */
  readonly to: Vec3Input;
  /** Outward normal direction of the facade (default `"south"` for X-walls, `"east"` for Z-walls). */
  readonly facing?: HorizontalFacing;
  /** Number of stories OR explicit per-story definitions (default 2). */
  readonly floors?: number | ReadonlyArray<FacadeFloorSpec>;
  /** Default story height in blocks when `floors` is a number (default 5). */
  readonly floorHeight?: number;
  /** Ground-level projecting plinth height (default 1). */
  readonly plinthHeight?: number;
  /** Target width of each window/door bay in blocks (default 4). */
  readonly bayWidth?: number;
  /** Explicit horizontal bay sequence (overrides automatic symmetric bay split). */
  readonly pattern?: ReadonlyArray<FacadeBayKind>;
  /** Place a ground-floor entrance door in the middle bay (default true). */
  readonly centerDoor?: boolean;
  readonly wallMaterial?: string;
  readonly pillarMaterial?: string;
  readonly plinthMaterial?: string;
  readonly trimMaterial?: string;
  readonly glassMaterial?: string;
  readonly doorMaterial?: string;
  readonly shutterMaterial?: string;
  /** Normal-axis relief depth (`1` projects pilasters/plinths/cornices +1 outward, `0` flat; default 1). */
  readonly reliefDepth?: number;
  readonly addCornice?: boolean;
  readonly addShutters?: boolean;
  readonly addPlanters?: boolean;
  readonly element?: string;
};

export type PlaceWindowOptions = {
  /** Bottom-center or bottom-left position `[x, y, z]` of the window opening. */
  readonly position?: Vec3Input;
  readonly width?: number;
  readonly height?: number;
  /** Outward facing normal of the wall (`"north" | "south" | "east" | "west"`, default `"south"`). */
  readonly facing?: HorizontalFacing;
  /** Total wall thickness to carve clean air/glass through so no backing blocks occlude the pane (default 3). */
  readonly wallThickness?: number;
  readonly glassMaterial?: string;
  readonly frameMaterial?: string;
  readonly sillMaterial?: string;
  readonly shutterMaterial?: string;
  readonly arched?: boolean;
  readonly planter?: boolean;
  readonly element?: string;
};

export type PlaceDoorOptions = {
  /** Bottom-left (or center for single door) floor block `[x, y, z]` inside the doorway. */
  readonly position?: Vec3Input;
  /** `1` for single door, `2` for paired double doors with left/right hinges (default 1). */
  readonly width?: 1 | 2;
  /** Outward direction the exterior of the door faces (default `"south"`). */
  readonly facing?: HorizontalFacing;
  /** Depth carved through the wall along the normal so the doorway is genuinely walkable (default 3). */
  readonly wallThickness?: number;
  /** Door block ID (e.g. `"spruce_door"`, `"dark_oak_door"`, `"oak_door"`, default `"spruce_door"`). */
  readonly material?: string;
  readonly frameMaterial?: string;
  readonly thresholdMaterial?: string;
  readonly transomGlass?: string;
  readonly open?: boolean;
  readonly element?: string;
};

export type StaircaseOptions = {
  readonly from?: Vec3Input;
  readonly to?: Vec3Input;
  /** Multi-landing polyline waypoints `[[x,y,z], ...]` (overrides `from`/`to` when >= 2 points). */
  readonly points?: ReadonlyArray<Vec3Input>;
  readonly width?: number;
  readonly material?: string;
  readonly railingMaterial?: string;
  readonly supportMaterial?: string;
  /** Vertical headroom carved above each tread in blocks (default 3; guarantees player walkability!). */
  readonly headroom?: number;
  readonly closedUnderside?: boolean;
  readonly addLanternPosts?: boolean;
  readonly element?: string;
};

export type ArchwayOptions = {
  readonly position?: Vec3Input;
  /** Clear interior opening width (default 3). */
  readonly width?: number;
  /** Total interior opening height to crown (default 5). */
  readonly height?: number;
  readonly depth?: number;
  readonly facing?: HorizontalFacing;
  readonly style?: "gothic" | "roman";
  readonly material?: string;
  readonly trimMaterial?: string;
  readonly carveOpening?: boolean;
  readonly element?: string;
};

export type FireplaceOptions = {
  readonly position?: Vec3Input;
  readonly facing?: HorizontalFacing;
  readonly width?: number;
  readonly chimneyHeight?: number;
  readonly material?: string;
  readonly trimMaterial?: string;
  readonly lit?: boolean;
  readonly element?: string;
};

export type ChandelierOptions = {
  /** Ceiling anchor point `[x, ceilingY, z]` from which the chandelier hangs downward. */
  readonly position?: Vec3Input;
  readonly chainLength?: number;
  readonly radius?: number;
  readonly chainMaterial?: string;
  readonly frameMaterial?: string;
  readonly lightMaterial?: string;
  readonly element?: string;
};

// ---------------- 2D Polygon Geometry Helpers ----------------

function toPoint2(p: Point2Input): [number, number] {
  if (Array.isArray(p)) {
    if (p.length === 2) {
      return [Number(p[0]), Number(p[1])];
    }
    if (p.length >= 3) {
      return [Number(p[0]), Number(p[2])];
    }
  }
  if (typeof p === "object" && p !== null) {
    const rec = p as Record<string, unknown>;
    if (typeof rec.x === "number" && typeof rec.z === "number") {
      return [rec.x, rec.z];
    }
  }
  throw new Error(`Invalid 2D footprint vertex: ${JSON.stringify(p)}`);
}

function polygonSignedArea2D(poly: ReadonlyArray<Point2D>): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

export function pointInPolygon2D(px: number, pz: number, poly: ReadonlyArray<Point2D>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0];
    const zi = poly[i]![1];
    const xj = poly[j]![0];
    const zj = poly[j]![1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Signed inward distance to a 2D polygon boundary:
 * `> 0` inside polygon, `< 0` outside polygon, `0` on boundary edges.
 * Also returns outward unit 2D normal `(nx, nz)` pointing away from the polygon interior.
 */
export function polygonInwardDistance2D(
  px: number,
  pz: number,
  poly: ReadonlyArray<Point2D>,
): { inwardDist: number; outwardNx: number; outwardNz: number } {
  const ccw = polygonSignedArea2D(poly) >= 0;
  let minDistSq = Infinity;
  let bestOutNx = 0;
  let bestOutNz = 1;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const lenSq = ex * ex + ez * ez;
    let t = 0;
    if (lenSq > 1e-9) {
      t = clamp(((px - a[0]) * ex + (pz - a[1]) * ez) / lenSq, 0, 1);
    }
    const cx = a[0] + ex * t;
    const cz = a[1] + ez * t;
    const dx = px - cx;
    const dz = pz - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDistSq) {
      minDistSq = dSq;
      const elen = Math.sqrt(lenSq) || 1;
      // For CCW polygon in (X, Z) where +X right, +Z down:
      // cross((ex, ez), (outNx, outNz)) < 0 -> outward normal is (ez/elen, -ex/elen) when area > 0?
      // Check: square (0,0)->(10,0)->(10,10)->(0,10): area = 0*0-10*0 + 10*10-10*0 + 10*10-0*10 + 0*0-0*10 = +100 > 0.
      // Edge 0: (0,0)->(10,0), ex=10, ez=0, interior is z>0, so outward is (0, -1) = (ez, -ex)/elen!
      if (ccw) {
        bestOutNx = ez / elen;
        bestOutNz = -ex / elen;
      } else {
        bestOutNx = -ez / elen;
        bestOutNz = ex / elen;
      }
    }
  }

  const unsignedDist = Math.sqrt(minDistSq);
  const inside = pointInPolygon2D(px, pz, poly);
  return {
    inwardDist: inside ? unsignedDist : -unsignedDist,
    outwardNx: bestOutNx,
    outwardNz: bestOutNz,
  };
}

function facingVectors(facing: HorizontalFacing): {
  /** Outward normal `(nx, nz)`. */
  readonly nx: number;
  readonly nz: number;
  /** Tangent right vector `(rx, rz)` when looking at the facade from outside. */
  readonly rx: number;
  readonly rz: number;
} {
  switch (facing) {
    case "south":
      return { nx: 0, nz: 1, rx: 1, rz: 0 };
    case "north":
      return { nx: 0, nz: -1, rx: -1, rz: 0 };
    case "east":
      return { nx: 1, nz: 0, rx: 0, rz: -1 };
    case "west":
      return { nx: -1, nz: 0, rx: 0, rz: 1 };
  }
}

function oppositeFacing(facing: HorizontalFacing): HorizontalFacing {
  switch (facing) {
    case "north":
      return "south";
    case "south":
      return "north";
    case "east":
      return "west";
    case "west":
      return "east";
  }
}

function tangentLeftFacing(facing: HorizontalFacing): HorizontalFacing {
  switch (facing) {
    case "south":
      return "west";
    case "north":
      return "east";
    case "east":
      return "south";
    case "west":
      return "north";
  }
}

function tangentRightFacing(facing: HorizontalFacing): HorizontalFacing {
  return oppositeFacing(tangentLeftFacing(facing));
}

function placeLocal(
  host: VoxelKernelHost,
  lx: number,
  ly: number,
  lz: number,
  material: string,
  state?: BlockState,
  element?: string,
): void {
  const off = host.getOffset();
  host.placeWorld(
    Math.floor(lx) + off.x,
    Math.floor(ly) + off.y,
    Math.floor(lz) + off.z,
    material,
    state,
    element,
  );
}

// ---------------- 1. Straight-Skeleton / Polygon SDF Roof Solver ----------------

function isRoofOptionsObject(v: unknown): v is RoofOptions {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    "material" in v &&
    typeof (v as Record<string, unknown>).material === "string"
  );
}

function stitchPlacedRoofStairs(
  host: VoxelKernelHost,
  placedStairs: ReadonlyMap<
    string,
    { wx: number; wy: number; wz: number; type: string; state: BlockState; element: string }
  >,
): void {
  const lookup = (x: number, y: number, z: number) => {
    const local = placedStairs.get(`${x},${y},${z}`);
    if (local) {
      return { isStair: true, facing: local.state.facing, half: local.state.half };
    }
    const existing = host.getWorldVoxel(x, y, z);
    if (existing && existing.type.endsWith("_stairs")) {
      return {
        isStair: true,
        facing: existing.state?.facing,
        half: existing.state?.half,
      };
    }
    return undefined;
  };

  for (const item of placedStairs.values()) {
    const shape = computeStairCornerShape(
      item.wx,
      item.wy,
      item.wz,
      item.state.facing,
      item.state.half,
      lookup,
    );
    if (shape !== (item.state.shape ?? "straight")) {
      host.placeWorld(
        item.wx,
        item.wy,
        item.wz,
        item.type,
        { ...item.state, shape },
        item.element,
      );
    }
  }
}

export function buildPolygonRoof(
  host: VoxelKernelHost,
  optionsOrBounds: RoofOptions | BoundsInput | ReadonlyArray<Point2Input>,
  maybeOptions?: Omit<RoofOptions, "bounds" | "footprint"> | string,
): { placedCount: number; apexY: number } {
  let opts: RoofOptions;
  if (isRoofOptionsObject(optionsOrBounds)) {
    opts = optionsOrBounds;
  } else if (
    Array.isArray(optionsOrBounds) &&
    optionsOrBounds.length >= 3 &&
    Array.isArray(optionsOrBounds[0]) &&
    (optionsOrBounds[0] as readonly unknown[]).length === 2
  ) {
    const extra =
      typeof maybeOptions === "string"
        ? { material: maybeOptions }
        : (maybeOptions ?? { material: "deepslate_tiles" });
    opts = { ...extra, footprint: optionsOrBounds as ReadonlyArray<Point2Input> };
  } else {
    const extra =
      typeof maybeOptions === "string"
        ? { material: maybeOptions }
        : (maybeOptions ?? { material: "deepslate_tiles" });
    opts = { ...extra, bounds: optionsOrBounds as BoundsInput };
  }

  let poly: Point2D[];
  let baseY = opts.baseY ?? 0;

  if (opts.footprint && opts.footprint.length >= 3) {
    poly = opts.footprint.map(toPoint2);
    if (opts.baseY === undefined) {
      const first = opts.footprint[0];
      if (Array.isArray(first) && first.length >= 3) {
        baseY = Math.floor(Number(first[1]));
      }
    }
  } else if (opts.bounds) {
    const box = parseBoundsInput(opts.bounds, "arch.roof.bounds");
    // Expand max corner by +1 so block bounds [x1..x2, z1..z2] span continuous [x1, x2+1] x [z1, z2+1]
    poly = [
      [box.min[0], box.min[2]],
      [box.max[0] + 1, box.min[2]],
      [box.max[0] + 1, box.max[2] + 1],
      [box.min[0], box.max[2] + 1],
    ];
    if (opts.baseY === undefined) {
      baseY = Math.floor(box.max[1]);
    }
  } else {
    throw new Error("arch.roof() requires either `footprint` (>= 3 2D vertices) or `bounds`.");
  }

  const style: RoofStyle = opts.style ?? "gable";
  const mainMat = host.validateMaterial(opts.material);
  const mainFamily = resolveSubBlockFamily(mainMat, host.isValidMaterial);
  const trimMat = opts.trimMaterial ? host.validateMaterial(opts.trimMaterial) : mainMat;
  const trimFamily = resolveSubBlockFamily(trimMat, host.isValidMaterial);
  const gableMat = opts.gableMaterial
    ? host.validateMaterial(opts.gableMaterial)
    : opts.trimMaterial
      ? trimMat
      : host.validateMaterial("stone_bricks");

  const overhang = Math.max(0, Math.min(6, Math.floor(opts.overhang ?? 1)));
  const fitSubBlocks = opts.fitSubBlocks !== false;
  const hollow = opts.hollow !== false;
  const shellThickness = Math.max(1, Math.floor(opts.shellThickness ?? 1));
  const element = opts.element?.trim() || "roof";
  const off = host.getOffset();

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [px, pz] of poly) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const ridgeAxis: "x" | "z" =
    opts.ridgeAxis === "x" || opts.ridgeAxis === "z"
      ? opts.ridgeAxis
      : spanX >= spanZ
        ? "x"
        : "z";

  const gx0 = Math.floor(minX) - overhang - 1;
  const gx1 = Math.ceil(maxX) + overhang + 1;
  const gz0 = Math.floor(minZ) - overhang - 1;
  const gz1 = Math.ceil(maxZ) + overhang + 1;
  const gw = gx1 - gx0 + 1;
  const gd = gz1 - gz0 + 1;

  // Precompute signed inward distance and max skeleton depth on the 2D grid
  const distGrid = new Float32Array(gw * gd);
  const activeMask = new Uint8Array(gw * gd);
  let maxInwardDist = 0.5;

  for (let iz = 0; iz < gd; iz++) {
    const pz = gz0 + iz + 0.5;
    for (let ix = 0; ix < gw; ix++) {
      const px = gx0 + ix + 0.5;
      const idx = iz * gw + ix;
      const { inwardDist } = polygonInwardDistance2D(px, pz, poly);
      distGrid[idx] = inwardDist;
      if (inwardDist > maxInwardDist) maxInwardDist = inwardDist;
      if (inwardDist >= -overhang - 0.05) {
        activeMask[idx] = 1;
      }
    }
  }

  const halfRun =
    style === "gable" || style === "gambrel" || style === "vault"
      ? (ridgeAxis === "x" ? spanZ : spanX) * 0.5 + overhang
      : maxInwardDist + overhang;

  const defaultSlope = style === "chinese_curved" ? 0.85 : style === "dome" ? 1.0 : 0.75;
  const slope = opts.slope ?? defaultSlope;
  const targetHeight = Math.max(1.5, opts.height ?? halfRun * slope);
  const eaveLift = opts.eaveLift ?? 1.75;

  // Precompute convex corners for Chinese flying-eave corner lift (`飞檐翘角`)
  const corners: Point2D[] = poly;
  const cornerRadius = Math.max(3.5, Math.min(10, Math.min(spanX, spanZ) * 0.32));

  const evalHeight = (px: number, pz: number, inwardDist: number): number => {
    const shifted = inwardDist + overhang;
    const u = clamp(shifted / Math.max(1e-4, halfRun), 0, 1);

    let h = 0;
    if (style === "gable" || style === "gambrel" || style === "vault") {
      // Compute cross-ridge normalized span at this slice along the polygon
      const centerCoord = ridgeAxis === "x" ? (minZ + maxZ) * 0.5 : (minX + maxX) * 0.5;
      const coord = ridgeAxis === "x" ? pz : px;
      const halfSpan = (ridgeAxis === "x" ? spanZ : spanX) * 0.5 + overhang;
      const v = clamp(1 - Math.abs(coord - centerCoord) / Math.max(1e-4, halfSpan), 0, 1);
      if (style === "gable") {
        h = targetHeight * v;
      } else if (style === "gambrel") {
        h =
          v < 0.42
            ? targetHeight * 0.62 * (v / 0.42)
            : targetHeight * (0.62 + 0.38 * ((v - 0.42) / 0.58));
      } else {
        // Barrel / Gothic vault
        h = targetHeight * Math.sqrt(Math.max(0, 1 - (1 - v) * (1 - v)));
      }
    } else if (style === "hip") {
      h = targetHeight * u;
    } else if (style === "mansard") {
      h =
        u < 0.42
          ? targetHeight * 0.68 * (u / 0.42)
          : targetHeight * (0.68 + 0.32 * ((u - 0.42) / 0.58));
    } else if (style === "dome") {
      h = targetHeight * Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)));
    } else {
      // `chinese_curved`: concave anti-sag curve y = H * u^1.48 + corner upturned flying eaves!
      h = targetHeight * Math.pow(u, 1.48);
      if (eaveLift > 0 && u < 0.45) {
        let minCornerDist = Infinity;
        for (const [cx, cz] of corners) {
          const d = Math.hypot(px - cx, pz - cz);
          if (d < minCornerDist) minCornerDist = d;
        }
        if (minCornerDist < cornerRadius) {
          const cornerWeight = Math.pow(1 - minCornerDist / cornerRadius, 1.7);
          const eaveWeight = 1 - smoothstep(0.0, 0.42, u);
          h += eaveLift * cornerWeight * eaveWeight;
        }
      }
    }
    return baseY + h;
  };

  const heightGrid = new Float32Array(gw * gd);
  for (let iz = 0; iz < gd; iz++) {
    const pz = gz0 + iz + 0.5;
    for (let ix = 0; ix < gw; ix++) {
      const idx = iz * gw + ix;
      if (!activeMask[idx]) continue;
      heightGrid[idx] = evalHeight(gx0 + ix + 0.5, pz, distGrid[idx]!);
    }
  }

  const placedStairs = new Map<
    string,
    { wx: number; wy: number; wz: number; type: string; state: BlockState; element: string }
  >();
  let placedCount = 0;
  let apexY = baseY;

  for (let iz = 0; iz < gd; iz++) {
    const lz = gz0 + iz;
    for (let ix = 0; ix < gw; ix++) {
      const idx = iz * gw + ix;
      if (!activeMask[idx]) continue;
      const lx = gx0 + ix;
      const d = distGrid[idx]!;
      const h = heightGrid[idx]!;
      const topY = Math.floor(h);
      const frac = h - topY;
      if (topY > apexY) apexY = topY;

      // Finite-difference slope gradient (dh/dx, dh/dz)
      const hL = ix > 0 && activeMask[idx - 1] ? heightGrid[idx - 1]! : h;
      const hR = ix + 1 < gw && activeMask[idx + 1] ? heightGrid[idx + 1]! : h;
      const hD = iz > 0 && activeMask[idx - gw] ? heightGrid[idx - gw]! : h;
      const hU = iz + 1 < gd && activeMask[idx + gw] ? heightGrid[idx + gw]! : h;
      const dhdx = (hR - hL) * 0.5;
      const dhdz = (hU - hD) * 0.5;
      // Outward surface normal of y - h(x,z) = 0 is (-dh/dx, 1, -dh/dz)
      const nLen = Math.hypot(dhdx, 1, dhdz) || 1;
      const nx = -dhdx / nLen;
      const ny = 1 / nLen;
      const nz = -dhdz / nLen;

      const isTrim =
        d <= -Math.max(0, overhang - 1) + 0.55 ||
        Math.hypot(dhdx, dhdz) < 0.16 && topY >= baseY + Math.floor(targetHeight) - 1;
      const family: SubBlockFamily = isTrim ? trimFamily : mainFamily;

      // Compute lowest neighbor topY so steep pitches never leave vertical air gaps
      let minNeighborTopY = topY;
      const neighbors: readonly [number, number][] = [
        [ix - 1, iz],
        [ix + 1, iz],
        [ix, iz - 1],
        [ix, iz + 1],
      ];
      for (const [nix, niz] of neighbors) {
        if (nix < 0 || nix >= gw || niz < 0 || niz >= gd) continue;
        const nIdx = niz * gw + nix;
        if (!activeMask[nIdx]) continue;
        const nyTop = Math.floor(heightGrid[nIdx]!);
        if (nyTop < minNeighborTopY) minNeighborTopY = nyTop;
      }

      const bottomShellY = hollow
        ? Math.max(baseY - 1, Math.min(topY - shellThickness + 1, minNeighborTopY))
        : baseY;

      // Fill supporting shell blocks below the top cap
      for (let y = bottomShellY; y < topY; y++) {
        const wx = lx + off.x;
        const wy = y + off.y;
        const wz = lz + off.z;
        host.placeWorld(wx, wy, wz, family.full, undefined, element);
        placedCount++;
      }

      // Place top surface block (stair, slab, or full block)
      const wx = lx + off.x;
      const wy = topY + off.y;
      const wz = lz + off.z;
      const slopeMag = Math.hypot(dhdx, dhdz);

      if (fitSubBlocks) {
        if (slopeMag < 0.38 && family.slab && frac < 0.55) {
          host.placeWorld(wx, wy, wz, family.slab, { half: "bottom" }, element);
          placedCount++;
        } else if (slopeMag >= 0.32 && slopeMag <= 1.85 && family.stairs) {
          // Stair `facing` points uphill (toward higher h, i.e. +dhdx / +dhdz)!
          let facing: BlockFacing;
          if (Math.abs(dhdx) >= Math.abs(dhdz)) {
            facing = dhdx >= 0 ? "east" : "west";
          } else {
            facing = dhdz >= 0 ? "south" : "north";
          }
          const stState: BlockState = { facing, half: "bottom", shape: "straight" };
          host.placeWorld(wx, wy, wz, family.stairs, stState, element);
          placedStairs.set(`${wx},${wy},${wz}`, {
            wx,
            wy,
            wz,
            type: family.stairs,
            state: stState,
            element,
          });
          placedCount++;

          // Add clean upside-down soffit stair underneath overhanging eaves
          if (d < 0 && wy - 1 >= baseY + off.y - 1 && !host.getWorldVoxel(wx, wy - 1, wz)) {
            const underFacing: BlockFacing =
              facing === "east"
                ? "west"
                : facing === "west"
                  ? "east"
                  : facing === "south"
                    ? "north"
                    : "south";
            host.placeWorld(
              wx,
              wy - 1,
              wz,
              family.stairs,
              { facing: underFacing, half: "top", shape: "straight" },
              element,
            );
            placedCount++;
          }
        } else {
          const fitted = fitNormalToSubBlock(nx, ny, nz, -(1 - frac) * 0.5, family);
          host.placeWorld(wx, wy, wz, fitted.type, fitted.state, element);
          placedCount++;
        }
      } else {
        host.placeWorld(wx, wy, wz, family.full, undefined, element);
        placedCount++;
      }

      // Fill triangular gable / gambrel / vault end-walls automatically along polygon boundary!
      if (
        (style === "gable" || style === "gambrel" || style === "vault") &&
        d >= -0.05 &&
        d <= 1.05
      ) {
        const isGableEnd =
          ridgeAxis === "x"
            ? lx <= Math.floor(minX) || lx >= Math.ceil(maxX) - 1
            : lz <= Math.floor(minZ) || lz >= Math.ceil(maxZ) - 1;
        if (isGableEnd) {
          for (let gy = baseY; gy < bottomShellY; gy++) {
            const gwx = lx + off.x;
            const gwy = gy + off.y;
            const gwz = lz + off.z;
            if (!host.getWorldVoxel(gwx, gwy, gwz)) {
              host.placeWorld(gwx, gwy, gwz, gableMat, undefined, element);
              placedCount++;
            }
          }
        }
      }
    }
  }

  if (placedStairs.size > 0) {
    stitchPlacedRoofStairs(host, placedStairs);
  }

  return { placedCount, apexY };
}

// ---------------- 2. Whimsical Curved Spline-Spine Turret Roof ----------------

export function buildTurretRoof(
  host: VoxelKernelHost,
  options: TurretRoofOptions,
): { placedCount: number; tip: [number, number, number] } {
  const radius = Math.max(2, options.radius ?? 5);
  const overhang = Math.max(0, options.overhang ?? 1);
  const totalR = radius + overhang;
  const height = Math.max(4, options.height ?? Math.round(radius * 2.4));
  const concavity = clamp(options.concavity ?? 1.35, 0.5, 3.0);
  const shape = options.shape ?? "circle";
  const fitSubBlocks = options.fitSubBlocks !== false;
  const hollow = options.hollow !== false;
  const element = options.element?.trim() || "roof";

  const mainMat = host.validateMaterial(options.material);
  const mainFamily = resolveSubBlockFamily(mainMat, host.isValidMaterial);
  const trimMat = options.trimMaterial ? host.validateMaterial(options.trimMaterial) : mainMat;
  const trimFamily = resolveSubBlockFamily(trimMat, host.isValidMaterial);
  const off = host.getOffset();

  let controlPoints: [number, number, number][];
  if (options.points && options.points.length >= 2) {
    controlPoints = options.points.map(toVec3);
  } else {
    const base = options.base ? toVec3(options.base) : ([0, 0, 0] as [number, number, number]);
    const [bx, bz] = options.bendOffset ?? [0, 0];
    controlPoints = [
      [base[0], base[1], base[2]],
      [base[0] + bx * 0.12, base[1] + height * 0.35, base[2] + bz * 0.12],
      [base[0] + bx * 0.52, base[1] + height * 0.72, base[2] + bz * 0.52],
      [base[0] + bx, base[1] + height, base[2] + bz],
    ];
  }

  const samples = sampleCentripetalCatmullRom(controlPoints, 0.35);
  const placedStairs = new Map<
    string,
    { wx: number; wy: number; wz: number; type: string; state: BlockState; element: string }
  >();
  let placedCount = 0;

  const evalShapeRadius = (angle: number, rBase: number): number => {
    if (shape === "square") {
      const m = Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
      return rBase / Math.max(0.5, m);
    }
    if (shape === "octagon") {
      const sector = Math.PI / 4;
      const local = ((angle % sector) + sector) % sector - sector * 0.5;
      return (rBase * Math.cos(sector * 0.5)) / Math.max(0.5, Math.cos(local));
    }
    if (shape === "star_gable") {
      return rBase * (1 + 0.22 * Math.cos(4 * angle));
    }
    return rBase;
  };

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const t = i / Math.max(1, samples.length - 1);
    const rHere = Math.max(0.45, totalR * Math.pow(1 - t, concavity));
    const ceilR = Math.ceil(rHere) + 1;
    const cy = Math.round(s[1]);

    for (let dz = -ceilR; dz <= ceilR; dz++) {
      for (let dx = -ceilR; dx <= ceilR; dx++) {
        const px = s[0] + dx;
        const pz = s[2] + dz;
        const dist = Math.hypot(px - s[0], pz - s[2]);
        const angle = Math.atan2(pz - s[2], px - s[0]);
        const rAllow = evalShapeRadius(angle, rHere);
        if (dist > rAllow) continue;
        if (hollow && rAllow > 2.2 && dist < rAllow - 1.45 && t > 0.03) continue;

        const isOuterBand = dist >= rAllow - 1.05;
        const isEaveTrim = t < 0.08 || (shape === "star_gable" && Math.cos(4 * angle) > 0.72);
        const family = isEaveTrim ? trimFamily : mainFamily;
        const lx = Math.round(px);
        const lz = Math.round(pz);
        const wx = lx + off.x;
        const wy = cy + off.y;
        const wz = lz + off.z;

        if (fitSubBlocks && isOuterBand && family.stairs && rHere > 1.2 && t < 0.88) {
          let facing: BlockFacing;
          if (Math.abs(dx) >= Math.abs(dz)) {
            facing = dx > 0 ? "west" : "east";
          } else {
            facing = dz > 0 ? "north" : "south";
          }
          const stState: BlockState = { facing, half: "bottom", shape: "straight" };
          host.placeWorld(wx, wy, wz, family.stairs, stState, element);
          placedStairs.set(`${wx},${wy},${wz}`, {
            wx,
            wy,
            wz,
            type: family.stairs,
            state: stState,
            element,
          });
          placedCount++;
        } else {
          host.placeWorld(wx, wy, wz, family.full, undefined, element);
          placedCount++;
        }
      }
    }
  }

  if (placedStairs.size > 0) {
    stitchPlacedRoofStairs(host, placedStairs);
  }

  const last = samples[samples.length - 1]!;
  return {
    placedCount,
    tip: [Math.round(last[0]), Math.round(last[1]), Math.round(last[2])],
  };
}

// ---------------- 3. Atomic Windows, Paired Double Doors, Staircases & Prefabs ----------------

export function placeArchitecturalWindow(
  host: VoxelKernelHost,
  posOrOpts: PlaceWindowOptions | Vec3Input,
  maybeOpts: Omit<PlaceWindowOptions, "position"> = {},
): { placedCount: number } {
  const opts: PlaceWindowOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;
  if (!opts.position) {
    throw new Error("arch.placeWindow() requires a `position` [x, y, z].");
  }

  const [bx, by, bz] = toVec3(opts.position).map(Math.floor) as [number, number, number];
  const width = Math.max(1, Math.floor(opts.width ?? 2));
  const height = Math.max(1, Math.floor(opts.height ?? 3));
  const facing: HorizontalFacing = opts.facing ?? "south";
  const wallThickness = Math.max(1, Math.floor(opts.wallThickness ?? 3));
  const glassMat = host.validateMaterial(opts.glassMaterial ?? "glass_pane");
  const frameMat = opts.frameMaterial ? host.validateMaterial(opts.frameMaterial) : undefined;
  const frameFamily = frameMat ? resolveSubBlockFamily(frameMat, host.isValidMaterial) : undefined;
  const sillMat = opts.sillMaterial
    ? host.validateMaterial(opts.sillMaterial)
    : frameFamily?.stairs ?? frameFamily?.slab;
  const shutterMat = opts.shutterMaterial ? host.validateMaterial(opts.shutterMaterial) : undefined;
  const element = opts.element ?? host.getCurrentElement();

  const { nx, nz, rx, rz } = facingVectors(facing);
  const halfBack = Math.floor(wallThickness / 2);
  let placedCount = 0;

  // 1. Carve clean opening through full wall thickness and place glass plane at depth 0
  for (let u = 0; u < width; u++) {
    for (let v = 0; v < height; v++) {
      // Skip top corners for wide arched windows
      const isArchCorner =
        Boolean(opts.arched) && width >= 3 && height >= 3 && v === height - 1 && (u === 0 || u === width - 1);
      const px = bx + rx * u;
      const py = by + v;
      const pz = bz + rz * u;

      for (let d = -halfBack; d <= wallThickness - 1 - halfBack; d++) {
        const tx = px + nx * d;
        const tz = pz + nz * d;
        if (d === 0) {
          if (isArchCorner && frameFamily?.stairs) {
            const stairFacing = u === 0 ? tangentLeftFacing(facing) : tangentRightFacing(facing);
            placeLocal(host, tx, py, tz, frameFamily.stairs, { facing: stairFacing, half: "top" }, element);
          } else {
            placeLocal(host, tx, py, tz, glassMat, undefined, element);
          }
          placedCount++;
        } else if (!isArchCorner) {
          placeLocal(host, tx, py, tz, "minecraft:air");
        }
      }
    }
  }

  // 2. Optional surrounding frame, outward sill, lintel, shutters, and flower planter
  if (frameMat) {
    for (let v = -1; v <= height; v++) {
      placeLocal(host, bx - rx, by + v, bz - rz, frameMat, undefined, element);
      placeLocal(host, bx + rx * width, by + v, bz + rz * width, frameMat, undefined, element);
      placedCount += 2;
    }
    for (let u = 0; u < width; u++) {
      placeLocal(host, bx + rx * u, by - 1, bz + rz * u, frameMat, undefined, element);
      placeLocal(host, bx + rx * u, by + height, bz + rz * u, frameMat, undefined, element);
      placedCount += 2;
    }
  }

  if (sillMat) {
    const sillIsStair = sillMat.endsWith("_stairs");
    const sillIsSlab = sillMat.endsWith("_slab");
    const sillState: BlockState | undefined = sillIsStair
      ? { facing: oppositeFacing(facing), half: "top" }
      : sillIsSlab
        ? { half: "top" }
        : undefined;
    for (let u = 0; u < width; u++) {
      const sx = bx + rx * u + nx;
      const sz = bz + rz * u + nz;
      placeLocal(host, sx, by - 1, sz, sillMat, sillState, element);
      placedCount++;
      if (opts.planter) {
        placeLocal(host, sx, by - 1, sz, host.validateMaterial("grass_block"), undefined, element);
        placeLocal(
          host,
          sx + nx,
          by - 1,
          sz + nz,
          host.validateMaterial("spruce_trapdoor"),
          { facing, open: true },
          element,
        );
        placeLocal(
          host,
          sx,
          by,
          sz,
          host.validateMaterial(u % 2 === 0 ? "potted_red_tulip" : "potted_fern"),
          undefined,
          element,
        );
        placedCount += 2;
      }
    }
  }

  // Projecting lintel hood
  if (frameFamily?.stairs) {
    for (let u = -1; u <= width; u++) {
      placeLocal(
        host,
        bx + rx * u + nx,
        by + height,
        bz + rz * u + nz,
        frameFamily.stairs,
        { facing: oppositeFacing(facing), half: "bottom" },
        element,
      );
      placedCount++;
    }
  }

  if (shutterMat) {
    const isTrapdoor = shutterMat.endsWith("_trapdoor");
    const stState: BlockState | undefined = isTrapdoor ? { facing, open: true } : undefined;
    for (let v = 0; v < height; v++) {
      placeLocal(host, bx - rx + nx, by + v, bz - rz + nz, shutterMat, stState, element);
      placeLocal(host, bx + rx * width + nx, by + v, bz + rz * width + nz, shutterMat, stState, element);
      placedCount += 2;
    }
  }

  return { placedCount };
}

export function placeArchitecturalDoor(
  host: VoxelKernelHost,
  posOrOpts: PlaceDoorOptions | Vec3Input,
  maybeOpts: Omit<PlaceDoorOptions, "position"> = {},
): { placedCount: number } {
  const opts: PlaceDoorOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;
  if (!opts.position) {
    throw new Error("arch.placeDoor() requires a `position` [x, y, z].");
  }

  const [bx, by, bz] = toVec3(opts.position).map(Math.floor) as [number, number, number];
  const width: 1 | 2 = opts.width === 2 ? 2 : 1;
  const facing: HorizontalFacing = opts.facing ?? "south";
  const wallThickness = Math.max(1, Math.floor(opts.wallThickness ?? 3));
  const rawDoor = opts.material ?? "spruce_door";
  const doorMat = host.validateMaterial(rawDoor.endsWith("_door") ? rawDoor : `${rawDoor}_door`);
  const frameMat = opts.frameMaterial ? host.validateMaterial(opts.frameMaterial) : undefined;
  const frameFamily = frameMat ? resolveSubBlockFamily(frameMat, host.isValidMaterial) : undefined;
  const thresholdMat = opts.thresholdMaterial
    ? host.validateMaterial(opts.thresholdMaterial)
    : frameMat ?? host.validateMaterial("polished_andesite");
  const transomGlass = opts.transomGlass ? host.validateMaterial(opts.transomGlass) : undefined;
  const element = opts.element ?? host.getCurrentElement();

  const { nx, nz, rx, rz } = facingVectors(facing);
  const halfBack = Math.floor(wallThickness / 2);
  const totalOpenHeight = transomGlass ? 3 : 2;
  let placedCount = 0;

  // 1. Solid threshold underfoot + exterior welcome step + carved walkthrough clearance
  for (let u = 0; u < width; u++) {
    const px = bx + rx * u;
    const pz = bz + rz * u;
    placeLocal(host, px, by - 1, pz, thresholdMat, undefined, element);
    placedCount++;

    // Exterior landing step if needed
    const stepFamily = resolveSubBlockFamily(thresholdMat, host.isValidMaterial);
    if (stepFamily.stairs) {
      placeLocal(
        host,
        px + nx,
        by - 1,
        pz + nz,
        stepFamily.stairs,
        { facing: oppositeFacing(facing), half: "bottom" },
        element,
      );
      placedCount++;
    }

    for (let d = -halfBack; d <= wallThickness - 1 - halfBack; d++) {
      for (let dy = 0; dy < totalOpenHeight; dy++) {
        placeLocal(host, px + nx * d, by + dy, pz + nz * d, "minecraft:air");
      }
    }

    // 2. Place paired 2-block vanilla door (`bottom` + `top` halves, left/right `hinge`)
    const hinge: BlockHinge = width === 2 ? (u === 0 ? "left" : "right") : "left";
    const bottomState: BlockState = {
      facing,
      half: "bottom",
      hinge,
      ...(opts.open !== undefined ? { open: opts.open } : {}),
    };
    placeLocal(host, px, by, pz, doorMat, bottomState, element);
    placeLocal(host, px, by + 1, pz, doorMat, { ...bottomState, half: "top" }, element);
    placedCount += 2;

    if (transomGlass) {
      placeLocal(host, px, by + 2, pz, transomGlass, undefined, element);
      placedCount++;
    }
  }

  // 3. Optional architectural portal surround
  if (frameMat) {
    for (let dy = 0; dy <= totalOpenHeight; dy++) {
      placeLocal(host, bx - rx, by + dy, bz - rz, frameMat, undefined, element);
      placeLocal(host, bx + rx * width, by + dy, bz + rz * width, frameMat, undefined, element);
      placedCount += 2;
    }
    for (let u = 0; u < width; u++) {
      placeLocal(host, bx + rx * u, by + totalOpenHeight, bz + rz * u, frameMat, undefined, element);
      placedCount++;
    }
    if (frameFamily?.stairs) {
      for (let u = -1; u <= width; u++) {
        placeLocal(
          host,
          bx + rx * u + nx,
          by + totalOpenHeight,
          bz + rz * u + nz,
          frameFamily.stairs,
          { facing: oppositeFacing(facing), half: "bottom" },
          element,
        );
        placedCount++;
      }
    }
  }

  return { placedCount };
}

export function buildStaircase(
  host: VoxelKernelHost,
  fromOrOpts: StaircaseOptions | Vec3Input,
  maybeTo?: Vec3Input,
  maybeOpts: Omit<StaircaseOptions, "from" | "to"> = {},
): { placedCount: number; steps: number } {
  const opts: StaircaseOptions = isVec3Candidate(fromOrOpts)
    ? { ...maybeOpts, from: fromOrOpts, ...(maybeTo ? { to: maybeTo } : {}) }
    : fromOrOpts;

  let waypoints: [number, number, number][];
  if (opts.points && opts.points.length >= 2) {
    waypoints = opts.points.map((p) => toVec3(p).map(Math.floor) as [number, number, number]);
  } else if (opts.from && opts.to) {
    waypoints = [
      toVec3(opts.from).map(Math.floor) as [number, number, number],
      toVec3(opts.to).map(Math.floor) as [number, number, number],
    ];
  } else {
    throw new Error("arch.staircase() requires `{ from, to }`, `(from, to, opts)`, or `{ points }`.");
  }

  const width = Math.max(1, Math.floor(opts.width ?? 3));
  const headroom = Math.max(2, Math.floor(opts.headroom ?? 3));
  const rawMat = opts.material ?? "stone_bricks";
  const mainMat = host.validateMaterial(rawMat);
  const family = resolveSubBlockFamily(mainMat, host.isValidMaterial);
  const stairBlock = family.stairs ?? mainMat;
  const isStair = stairBlock.endsWith("_stairs");
  const supportMat = opts.supportMaterial ? host.validateMaterial(opts.supportMaterial) : family.full;
  const railMat = opts.railingMaterial ? host.validateMaterial(opts.railingMaterial) : undefined;
  const closedUnderside = opts.closedUnderside !== false;
  const element = opts.element ?? host.getCurrentElement();

  let placedCount = 0;
  let totalSteps = 0;
  const halfLeft = Math.floor((width - 1) / 2);
  const halfRight = width - 1 - halfLeft;

  for (let seg = 0; seg < waypoints.length - 1; seg++) {
    const a = waypoints[seg]!;
    const b = waypoints[seg + 1]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const runSteps = Math.max(1, Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dy)));

    // Ascent direction determines stair `facing` and lateral width axis
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const upFacing: HorizontalFacing = alongX
      ? dx >= 0
        ? "east"
        : "west"
      : dz >= 0
        ? "south"
        : "north";
    const downFacing = oppositeFacing(upFacing);
    const stairFacing = dy >= 0 ? upFacing : downFacing;
    const latX = alongX ? 0 : 1;
    const latZ = alongX ? 1 : 0;

    let prevY: number | null = null;
    for (let s = 0; s <= runSteps; s++) {
      const t = s / runSteps;
      const cx = Math.round(lerp(a[0], b[0], t));
      const cy = Math.round(lerp(a[1], b[1], t));
      const cz = Math.round(lerp(a[2], b[2], t));
      const yChanged = prevY === null || cy !== prevY;

      for (let w = -halfLeft; w <= halfRight; w++) {
        const px = cx + latX * w;
        const pz = cz + latZ * w;

        // Carve vertical headroom first so stairs cutting through floor slabs are 100% walkable
        for (let h = 1; h <= headroom; h++) {
          placeLocal(host, px, cy + h, pz, "minecraft:air");
        }

        const isBalustradeCol = Boolean(railMat) && width >= 3 && (w === -halfLeft || w === halfRight);
        if (yChanged && isStair && !isBalustradeCol) {
          placeLocal(host, px, cy, pz, stairBlock, { facing: stairFacing, half: "bottom" }, element);
          placedCount++;
          if (closedUnderside) {
            placeLocal(
              host,
              px,
              cy - 1,
              pz,
              stairBlock,
              { facing: oppositeFacing(stairFacing), half: "top" },
              element,
            );
            placedCount++;
          }
        } else {
          placeLocal(host, px, cy, pz, supportMat, undefined, element);
          placedCount++;
        }

        if (isBalustradeCol && railMat) {
          placeLocal(host, px, cy + 1, pz, railMat, undefined, element);
          placedCount++;
          if (opts.addLanternPosts && (s === 0 || s === runSteps)) {
            placeLocal(host, px, cy + 2, pz, host.validateMaterial("lantern"), undefined, element);
            placedCount++;
          }
        }
      }

      prevY = cy;
      totalSteps++;
    }
  }

  return { placedCount, steps: totalSteps };
}

export function buildArchway(
  host: VoxelKernelHost,
  posOrOpts: ArchwayOptions | Vec3Input,
  maybeOpts: Omit<ArchwayOptions, "position"> = {},
): { placedCount: number } {
  const opts: ArchwayOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;
  if (!opts.position) {
    throw new Error("arch.archway() requires a `position` [x, y, z] (bottom-center of opening).");
  }

  const [cx, by, cz] = toVec3(opts.position).map(Math.floor) as [number, number, number];
  const width = Math.max(1, Math.floor(opts.width ?? 3));
  const height = Math.max(3, Math.floor(opts.height ?? 5));
  const depth = Math.max(1, Math.floor(opts.depth ?? 2));
  const facing: HorizontalFacing = opts.facing ?? "south";
  const style = opts.style ?? "gothic";
  const mainMat = host.validateMaterial(opts.material ?? "stone_bricks");
  const family = resolveSubBlockFamily(mainMat, host.isValidMaterial);
  const trimMat = opts.trimMaterial ? host.validateMaterial(opts.trimMaterial) : mainMat;
  const trimFamily = resolveSubBlockFamily(trimMat, host.isValidMaterial);
  const carve = opts.carveOpening !== false;
  const element = opts.element ?? host.getCurrentElement();

  const { nx, nz, rx, rz } = facingVectors(facing);
  const halfW = (width - 1) * 0.5;
  const springY = by + Math.max(2, Math.floor(height * 0.55));
  const crownY = by + height;
  const archRise = Math.max(1, crownY - springY);
  let placedCount = 0;

  const uMin = -Math.ceil(halfW) - 1;
  const uMax = Math.ceil(halfW) + 1;

  for (let d = 0; d < depth; d++) {
    for (let u = uMin; u <= uMax; u++) {
      const absU = Math.abs(u - (width % 2 === 0 ? 0.5 : 0));
      const normU = clamp(absU / Math.max(0.5, halfW + 0.8), 0, 1);
      const archCurve =
        style === "gothic"
          ? Math.pow(Math.max(0, 1 - normU), 0.68)
          : Math.sqrt(Math.max(0, 1 - normU * normU));
      const clearTopY = Math.round(springY + archRise * archCurve);

      for (let y = by; y <= crownY + 1; y++) {
        const px = cx + rx * u + nx * d;
        const pz = cz + rz * u + nz * d;
        const isPillar = u === uMin || u === uMax;

        if (isPillar && y <= springY + 1) {
          placeLocal(host, px, y, pz, y === springY ? trimMat : mainMat, undefined, element);
          placedCount++;
        } else if (y === clearTopY + 1 || (isPillar && y <= crownY + 1)) {
          placeLocal(host, px, y, pz, trimMat, undefined, element);
          placedCount++;
        } else if (y === clearTopY && absU > 0.25 && trimFamily.stairs) {
          const stFacing = u < 0 ? tangentLeftFacing(facing) : tangentRightFacing(facing);
          placeLocal(host, px, y, pz, trimFamily.stairs, { facing: stFacing, half: "top" }, element);
          placedCount++;
        } else if (y > clearTopY + 1 && y <= crownY + 1) {
          placeLocal(host, px, y, pz, family.full, undefined, element);
          placedCount++;
        } else if (carve && y < clearTopY && !isPillar) {
          placeLocal(host, px, y, pz, "minecraft:air");
        }
      }
    }
  }

  return { placedCount };
}

export function buildFireplace(
  host: VoxelKernelHost,
  posOrOpts: FireplaceOptions | Vec3Input,
  maybeOpts: Omit<FireplaceOptions, "position"> = {},
): { placedCount: number } {
  const opts: FireplaceOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;
  if (!opts.position) {
    throw new Error("arch.fireplace() requires a `position` [x, y, z].");
  }

  const [cx, by, cz] = toVec3(opts.position).map(Math.floor) as [number, number, number];
  const facing: HorizontalFacing = opts.facing ?? "south";
  const width = Math.max(3, Math.floor(opts.width ?? 5));
  const chimneyHeight = Math.max(4, Math.floor(opts.chimneyHeight ?? 8));
  const mainMat = host.validateMaterial(opts.material ?? "cobblestone");
  const family = resolveSubBlockFamily(mainMat, host.isValidMaterial);
  const trimMat = opts.trimMaterial
    ? host.validateMaterial(opts.trimMaterial)
    : host.validateMaterial("spruce_planks");
  const trimFamily = resolveSubBlockFamily(trimMat, host.isValidMaterial);
  const lit = opts.lit !== false;
  const element = opts.element ?? host.getCurrentElement();

  const { nx, nz, rx, rz } = facingVectors(facing);
  const halfW = Math.floor(width / 2);
  let placedCount = 0;

  // Hearth box + firebox cavity
  for (let u = -halfW; u <= halfW; u++) {
    for (let d = -1; d <= 1; d++) {
      placeLocal(host, cx + rx * u + nx * d, by, cz + rz * u + nz * d, mainMat, undefined, element);
      placedCount++;
    }
    for (let dy = 1; dy <= 3; dy++) {
      const isSide = Math.abs(u) === halfW;
      // Back wall
      placeLocal(host, cx + rx * u - nx, by + dy, cz + rz * u - nz, mainMat, undefined, element);
      placedCount++;
      if (isSide || dy === 3) {
        placeLocal(host, cx + rx * u, by + dy, cz + rz * u, mainMat, undefined, element);
        placedCount++;
      } else if (dy === 1) {
        if (lit && u === 0) {
          placeLocal(
            host,
            cx + rx * u,
            by + 1,
            cz + rz * u,
            host.validateMaterial("campfire"),
            { facing, powered: true },
            element,
          );
          placedCount++;
        } else {
          placeLocal(host, cx + rx * u, by + 1, cz + rz * u, "minecraft:air");
        }
        placeLocal(
          host,
          cx + rx * u + nx,
          by + 1,
          cz + rz * u + nz,
          host.validateMaterial("iron_bars"),
          undefined,
          element,
        );
        placedCount++;
      } else {
        placeLocal(host, cx + rx * u, by + dy, cz + rz * u, "minecraft:air");
      }
    }

    // Mantelpiece shelf
    const shelfBlock = trimFamily.stairs ?? trimFamily.slab ?? trimMat;
    const shelfState: BlockState | undefined = shelfBlock.endsWith("_stairs")
      ? { facing: oppositeFacing(facing), half: "top" }
      : shelfBlock.endsWith("_slab")
        ? { half: "top" }
        : undefined;
    placeLocal(host, cx + rx * u + nx, by + 3, cz + rz * u + nz, shelfBlock, shelfState, element);
    placedCount++;
  }

  // Tapering chimney flue + decorative pot
  for (let dy = 4; dy <= chimneyHeight; dy++) {
    const taper = dy > 5 ? 1 : Math.min(halfW, 1);
    for (let u = -taper; u <= taper; u++) {
      for (let d = -1; d <= 0; d++) {
        if (u === 0 && d === 0 && dy < chimneyHeight) {
          placeLocal(host, cx, by + dy, cz, "minecraft:air");
        } else {
          placeLocal(host, cx + rx * u + nx * d, by + dy, cz + rz * u + nz * d, family.full, undefined, element);
          placedCount++;
        }
      }
    }
  }
  placeLocal(
    host,
    cx,
    by + chimneyHeight + 1,
    cz,
    host.validateMaterial("decorated_pot"),
    undefined,
    element,
  );
  placedCount++;

  return { placedCount };
}

export function buildChandelier(
  host: VoxelKernelHost,
  posOrOpts: ChandelierOptions | Vec3Input,
  maybeOpts: Omit<ChandelierOptions, "position"> = {},
): { placedCount: number } {
  const opts: ChandelierOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;
  if (!opts.position) {
    throw new Error("arch.chandelier() requires a ceiling `position` [x, ceilingY, z].");
  }

  const [cx, cy, cz] = toVec3(opts.position).map(Math.floor) as [number, number, number];
  const chainLen = Math.max(1, Math.floor(opts.chainLength ?? 3));
  const radius = Math.max(1, Math.min(4, Math.floor(opts.radius ?? 2)));
  const chainMat = host.validateMaterial(opts.chainMaterial ?? "chain");
  const frameMat = host.validateMaterial(opts.frameMaterial ?? "dark_oak_fence");
  const lightMat = host.validateMaterial(opts.lightMaterial ?? "lantern");
  const element = opts.element ?? host.getCurrentElement();

  let placedCount = 0;
  for (let dy = 0; dy < chainLen; dy++) {
    placeLocal(host, cx, cy - dy, cz, chainMat, { axis: "y" }, element);
    placedCount++;
  }

  const hubY = cy - chainLen;
  placeLocal(host, cx, hubY, cz, frameMat, undefined, element);
  placeLocal(host, cx, hubY - 1, cz, lightMat, undefined, element);
  placedCount += 2;

  const dirs: readonly [number, number][] =
    radius >= 2
      ? [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]
      : [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];

  for (const [dx, dz] of dirs) {
    const armLen = dx !== 0 && dz !== 0 ? Math.max(1, radius - 1) : radius;
    for (let s = 1; s <= armLen; s++) {
      placeLocal(host, cx + dx * s, hubY, cz + dz * s, frameMat, undefined, element);
      placedCount++;
    }
    const ax = cx + dx * armLen;
    const az = cz + dz * armLen;
    const isCandle = lightMat.includes("candle");
    if (isCandle) {
      placeLocal(host, ax, hubY + 1, az, lightMat, { powered: true }, element);
    } else {
      placeLocal(host, ax, hubY - 1, az, lightMat, undefined, element);
    }
    placedCount++;
  }

  return { placedCount };
}

// ---------------- 4. Declarative CGA 2D Split Grammar Facade ----------------

export function buildCgaFacade(
  host: VoxelKernelHost,
  options: FacadeOptions,
): { placedCount: number; totalHeight: number; totalWidth: number } {
  const from = toVec3(options.from).map(Math.floor) as [number, number, number];
  const to = toVec3(options.to).map(Math.floor) as [number, number, number];
  const baseY = Math.min(from[1], to[1]);

  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const totalWidth = Math.max(1, (alongX ? Math.abs(dx) : Math.abs(dz)) + 1);
  const stepX = alongX ? (dx >= 0 ? 1 : -1) : 0;
  const stepZ = alongX ? 0 : dz >= 0 ? 1 : -1;

  const facing: HorizontalFacing =
    options.facing ?? (alongX ? "south" : "east");
  const { nx, nz } = facingVectors(facing);

  const wallMat = host.validateMaterial(options.wallMaterial ?? "stone_bricks");
  const pillarMat = host.validateMaterial(options.pillarMaterial ?? "polished_deepslate");
  const plinthMat = host.validateMaterial(options.plinthMaterial ?? pillarMat);
  const plinthFamily = resolveSubBlockFamily(plinthMat, host.isValidMaterial);
  const trimMat = host.validateMaterial(options.trimMaterial ?? pillarMat);
  const trimFamily = resolveSubBlockFamily(trimMat, host.isValidMaterial);
  const glassMat = host.validateMaterial(options.glassMaterial ?? "glass_pane");
  const doorMat = options.doorMaterial ?? "spruce_door";
  const shutterMat =
    options.addShutters || options.shutterMaterial
      ? host.validateMaterial(options.shutterMaterial ?? "spruce_trapdoor")
      : undefined;

  const relief = clamp(Math.floor(options.reliefDepth ?? 1), 0, 2);
  const plinthHeight = Math.max(0, Math.floor(options.plinthHeight ?? 1));
  const defaultFloorHeight = Math.max(3, Math.floor(options.floorHeight ?? 5));
  const element = options.element ?? host.getCurrentElement();

  const floorSpecs: FacadeFloorSpec[] =
    typeof options.floors === "number" || options.floors === undefined
      ? Array.from({ length: Math.max(1, Math.floor(options.floors ?? 2)) }, (_, idx) => ({
          height: defaultFloorHeight,
          hasStringcourse: true,
          hasShutters: Boolean(shutterMat),
          hasPlanter: Boolean(options.addPlanters) && idx > 0,
        }))
      : [...options.floors];

  // Build horizontal CGA bay subdivision segments: { kind, uStart, len }
  type BaySpan = { kind: FacadeBayKind; uStart: number; len: number };
  const buildBaySpans = (floorIdx: number, explicitPattern?: ReadonlyArray<FacadeBayKind>): BaySpan[] => {
    const pat = explicitPattern ?? options.pattern;
    if (totalWidth <= 4) {
      return [
        {
          kind: floorIdx === 0 && options.centerDoor !== false ? "door" : "window",
          uStart: 0,
          len: totalWidth,
        },
      ];
    }

    if (pat && pat.length > 0) {
      const fixedCols = pat.filter((k) => k === "corner" || k === "pilaster").length;
      const flexCount = Math.max(1, pat.length - fixedCols);
      const remaining = Math.max(flexCount, totalWidth - fixedCols);
      const baseFlex = Math.max(1, Math.floor(remaining / flexCount));
      let extra = remaining - baseFlex * flexCount;
      const spans: BaySpan[] = [];
      let cursor = 0;
      for (const k of pat) {
        if (cursor >= totalWidth) break;
        const isFixed = k === "corner" || k === "pilaster";
        let len = isFixed ? 1 : baseFlex + (extra > 0 ? 1 : 0);
        if (!isFixed && extra > 0) extra--;
        len = Math.min(len, totalWidth - cursor);
        const resolvedKind: FacadeBayKind =
          k === "door" && floorIdx > 0 ? "window" : k;
        spans.push({ kind: resolvedKind, uStart: cursor, len });
        cursor += len;
      }
      if (cursor < totalWidth && spans.length > 0) {
        spans[spans.length - 1]!.len += totalWidth - cursor;
      }
      return spans;
    }

    // Automatic symmetric architectural bay split: Corner | Bay | Pilaster | Bay | ... | Corner
    const bayW = Math.max(2, Math.floor(options.bayWidth ?? 4));
    const innerAvail = totalWidth - 2;
    const bayCount = Math.max(1, Math.round((innerAvail + 1) / (bayW + 1)));
    const pilasterCount = Math.max(0, bayCount - 1);
    const totalBayCells = Math.max(bayCount, innerAvail - pilasterCount);
    const baseBayW = Math.floor(totalBayCells / bayCount);
    const rem = totalBayCells - baseBayW * bayCount;

    const spans: BaySpan[] = [{ kind: "corner", uStart: 0, len: 1 }];
    let cursor = 1;
    const midBay = Math.floor(bayCount / 2);
    for (let b = 0; b < bayCount; b++) {
      // Distribute extra width symmetrically toward the center bay
      const boost =
        rem > 0 && Math.abs(b - midBay) <= Math.floor((rem - 1) / 2) ? 1 : 0;
      const w = Math.max(1, Math.min(totalWidth - 1 - cursor, baseBayW + boost));
      const isCenterDoor =
        floorIdx === 0 && options.centerDoor !== false && b === midBay;
      spans.push({
        kind: isCenterDoor ? "door" : floorIdx === floorSpecs.length - 1 ? "arch_window" : "window",
        uStart: cursor,
        len: w,
      });
      cursor += w;
      if (b < bayCount - 1 && cursor < totalWidth - 1) {
        spans.push({ kind: "pilaster", uStart: cursor, len: 1 });
        cursor += 1;
      }
    }
    if (cursor < totalWidth) {
      spans.push({ kind: "corner", uStart: cursor, len: totalWidth - cursor });
    }
    return spans;
  };

  let placedCount = 0;
  let curY = baseY;

  // 1. Ground plinth with outward normal relief bevel
  if (plinthHeight > 0) {
    const groundSpans = buildBaySpans(0, floorSpecs[0]?.bays);
    const doorRange = groundSpans.find((s) => s.kind === "door");
    for (let u = 0; u < totalWidth; u++) {
      const wx = from[0] + stepX * u;
      const wz = from[2] + stepZ * u;
      for (let py = 0; py < plinthHeight; py++) {
        placeLocal(host, wx, curY + py, wz, plinthMat, undefined, element);
        placedCount++;
      }
      const inDoorway =
        doorRange && u >= doorRange.uStart && u < doorRange.uStart + doorRange.len;
      if (relief > 0 && !inDoorway) {
        for (let py = 0; py < plinthHeight - 1; py++) {
          placeLocal(host, wx + nx, curY + py, wz + nz, plinthMat, undefined, element);
          placedCount++;
        }
        const capBlock = plinthFamily.stairs ?? plinthFamily.slab ?? plinthMat;
        const capState: BlockState | undefined = capBlock.endsWith("_stairs")
          ? { facing: oppositeFacing(facing), half: "bottom" }
          : capBlock.endsWith("_slab")
            ? { half: "bottom" }
            : undefined;
        placeLocal(host, wx + nx, curY + plinthHeight - 1, wz + nz, capBlock, capState, element);
        placedCount++;
      }
    }
    curY += plinthHeight;
  }

  // 2. Story-by-story CGA split
  for (let fIdx = 0; fIdx < floorSpecs.length; fIdx++) {
    const floor = floorSpecs[fIdx]!;
    const fh = Math.max(3, Math.floor(floor.height));
    const storyWallMat = floor.wallMaterial
      ? host.validateMaterial(floor.wallMaterial)
      : wallMat;
    const spans = buildBaySpans(fIdx, floor.bays);

    // Fill baseline wall plane + projecting corner quoins & pilasters
    for (const span of spans) {
      for (let du = 0; du < span.len; du++) {
        const u = span.uStart + du;
        const wx = from[0] + stepX * u;
        const wz = from[2] + stepZ * u;
        const isColumn = span.kind === "corner" || span.kind === "pilaster";
        const colMat = isColumn ? pillarMat : storyWallMat;

        for (let dy = 0; dy < fh; dy++) {
          placeLocal(host, wx, curY + dy, wz, colMat, undefined, element);
          placedCount++;
          if (isColumn && relief > 0) {
            placeLocal(host, wx + nx, curY + dy, wz + nz, pillarMat, undefined, element);
            placedCount++;
          }
        }
      }
    }

    // Carve & populate functional window / door bays
    for (const span of spans) {
      if (span.kind === "window" || span.kind === "arch_window") {
        const margin = span.len >= 4 ? 1 : 0;
        const winW = Math.max(1, span.len - margin * 2);
        const winH = Math.max(1, Math.min(fh - 2, floor.windowHeight ?? fh - 2));
        const winU = span.uStart + margin;
        const winY = curY + 1;
        const wx = from[0] + stepX * winU;
        const wz = from[2] + stepZ * winU;
        // Align window `rx, rz` with wall walk direction
        const { rx } = facingVectors(facing);
        const sameTangent = alongX ? rx === stepX : facingVectors(facing).rz === stepZ;
        const startU = sameTangent ? winU : winU + winW - 1;
        const pos: [number, number, number] = [
          from[0] + stepX * startU,
          winY,
          from[2] + stepZ * startU,
        ];
        void wx;
        void wz;
        const res = placeArchitecturalWindow(host, {
          position: pos,
          width: winW,
          height: winH,
          facing,
          wallThickness: 3,
          glassMaterial: glassMat,
          frameMaterial: trimMat,
          shutterMaterial:
            floor.hasShutters && span.len >= 4 ? shutterMat : undefined,
          arched: span.kind === "arch_window" || winW >= 3,
          planter: Boolean(floor.hasPlanter),
          element,
        });
        placedCount += res.placedCount;
      } else if (span.kind === "door") {
        const doorW: 1 | 2 = span.len >= 2 && span.len % 2 === 0 ? 2 : 1;
        const doorOffset = Math.floor((span.len - doorW) / 2);
        const { rx, rz } = facingVectors(facing);
        const sameTangent = alongX ? rx === stepX : rz === stepZ;
        const firstU = span.uStart + doorOffset;
        const startU = sameTangent ? firstU : firstU + doorW - 1;
        const doorY = plinthHeight > 0 ? baseY + Math.max(0, plinthHeight - 1) : curY;
        const pos: [number, number, number] = [
          from[0] + stepX * startU,
          doorY + (plinthHeight > 0 ? 1 : 0),
          from[2] + stepZ * startU,
        ];
        const res = placeArchitecturalDoor(host, {
          position: pos,
          width: doorW,
          facing,
          wallThickness: 3,
          material: doorMat,
          frameMaterial: trimMat,
          thresholdMaterial: plinthMat,
          transomGlass: fh >= 5 ? glassMat : undefined,
          element,
        });
        placedCount += res.placedCount;
      }
    }

    curY += fh;

    // Inter-story stringcourse belt
    if (floor.hasStringcourse !== false && fIdx < floorSpecs.length - 1 && relief > 0) {
      const beltBlock = trimFamily.slab ?? trimFamily.stairs ?? trimMat;
      const beltState: BlockState | undefined = beltBlock.endsWith("_slab")
        ? { half: "top" }
        : beltBlock.endsWith("_stairs")
          ? { facing: oppositeFacing(facing), half: "top" }
          : undefined;
      for (let u = 0; u < totalWidth; u++) {
        const wx = from[0] + stepX * u;
        const wz = from[2] + stepZ * u;
        placeLocal(host, wx + nx, curY - 1, wz + nz, beltBlock, beltState, element);
        placedCount++;
      }
    }
  }

  // 3. Top projecting cornice crown
  if (options.addCornice !== false) {
    const corbelBlock = trimFamily.stairs ?? trimMat;
    const capBlock = trimFamily.slab ?? trimMat;
    for (let u = 0; u < totalWidth; u++) {
      const wx = from[0] + stepX * u;
      const wz = from[2] + stepZ * u;
      placeLocal(host, wx, curY, wz, trimMat, undefined, element);
      placedCount++;
      if (relief > 0) {
        placeLocal(
          host,
          wx + nx,
          curY,
          wz + nz,
          corbelBlock,
          corbelBlock.endsWith("_stairs") ? { facing, half: "top" } : undefined,
          element,
        );
        placedCount++;
        if (capBlock.endsWith("_slab")) {
          placeLocal(
            host,
            wx + nx,
            curY + 1,
            wz + nz,
            capBlock,
            { half: "bottom" },
            element,
          );
          placedCount++;
        }
      }
    }
    curY += 1;
  }

  return {
    placedCount,
    totalHeight: curY - baseY,
    totalWidth,
  };
}

export type ArchNamespace = {
  readonly roof: (
    optionsOrBounds: RoofOptions | BoundsInput | ReadonlyArray<Point2Input>,
    maybeOptions?: Omit<RoofOptions, "bounds" | "footprint"> | string,
  ) => { placedCount: number; apexY: number };
  readonly turretRoof: (
    options: TurretRoofOptions,
  ) => { placedCount: number; tip: [number, number, number] };
  readonly facade: (
    options: FacadeOptions,
  ) => { placedCount: number; totalHeight: number; totalWidth: number };
  readonly placeWindow: (
    posOrOpts: PlaceWindowOptions | Vec3Input,
    maybeOpts?: Omit<PlaceWindowOptions, "position">,
  ) => { placedCount: number };
  readonly placeDoor: (
    posOrOpts: PlaceDoorOptions | Vec3Input,
    maybeOpts?: Omit<PlaceDoorOptions, "position">,
  ) => { placedCount: number };
  readonly staircase: (
    fromOrOpts: StaircaseOptions | Vec3Input,
    maybeTo?: Vec3Input,
    maybeOpts?: Omit<StaircaseOptions, "from" | "to">,
  ) => { placedCount: number; steps: number };
  readonly archway: (
    posOrOpts: ArchwayOptions | Vec3Input,
    maybeOpts?: Omit<ArchwayOptions, "position">,
  ) => { placedCount: number };
  readonly fireplace: (
    posOrOpts: FireplaceOptions | Vec3Input,
    maybeOpts?: Omit<FireplaceOptions, "position">,
  ) => { placedCount: number };
  readonly chandelier: (
    posOrOpts: ChandelierOptions | Vec3Input,
    maybeOpts?: Omit<ChandelierOptions, "position">,
  ) => { placedCount: number };
  readonly repairPhysics: (options?: PhysicsRepairOptions) => PhysicsRepairReport;
};

export function createArchNamespace(host: VoxelKernelHost): ArchNamespace {
  return Object.freeze({
    roof: (optionsOrBounds, maybeOptions) => buildPolygonRoof(host, optionsOrBounds, maybeOptions),
    turretRoof: (options) => buildTurretRoof(host, options),
    facade: (options) => buildCgaFacade(host, options),
    placeWindow: (posOrOpts, maybeOpts) => placeArchitecturalWindow(host, posOrOpts, maybeOpts),
    placeDoor: (posOrOpts, maybeOpts) => placeArchitecturalDoor(host, posOrOpts, maybeOpts),
    staircase: (fromOrOpts, maybeTo, maybeOpts) =>
      buildStaircase(host, fromOrOpts, maybeTo, maybeOpts),
    archway: (posOrOpts, maybeOpts) => buildArchway(host, posOrOpts, maybeOpts),
    fireplace: (posOrOpts, maybeOpts) => buildFireplace(host, posOrOpts, maybeOpts),
    chandelier: (posOrOpts, maybeOpts) => buildChandelier(host, posOrOpts, maybeOpts),
    repairPhysics: (options) => runPhysicsRepairPass(host, options),
  });
}
