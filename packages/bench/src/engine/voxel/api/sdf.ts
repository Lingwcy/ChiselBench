import type { BlockState, BoundingBox } from "../../shared/voxel.ts";
import { extractInlineBlockState, type Axis3 } from "./core.ts";
import {
  clamp,
  computeStairCornerShape,
  expandBBox,
  fbm3D,
  fitNormalToSubBlock,
  intersectBBox,
  isVec3Candidate,
  lerp,
  norm3,
  parseBoundsInput,
  resolveSubBlockFamily,
  rotateAroundAxis,
  toVec3,
  unionBBox,
  type BoundsInput,
  type SubBlockFamily,
  type Vec3,
  type Vec3Input,
} from "./math3d.ts";
import {
  createMaterialRamp,
  isMaterialRamp,
  type MaterialRamp,
  type VoxelKernelHost,
} from "./shading.ts";

export type SdfNode = {
  readonly kind: "sdf_node";
  readonly bounds: BoundingBox;
  eval(x: number, y: number, z: number): number;
};

export function isSdfNode(value: unknown): value is SdfNode {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "sdf_node" &&
    typeof (value as { eval?: unknown }).eval === "function"
  );
}

function makeNode(
  bounds: BoundingBox,
  evalFn: (x: number, y: number, z: number) => number,
): SdfNode {
  return {
    kind: "sdf_node",
    bounds,
    eval: evalFn,
  };
}

function parseSdfPointArg(
  args: readonly unknown[],
  startIdx: number,
  fnName: string,
): { vec: [number, number, number]; nextIdx: number } {
  const first = args[startIdx];
  if (isVec3Candidate(first)) {
    return { vec: toVec3(first), nextIdx: startIdx + 1 };
  }
  if (
    typeof first === "number" &&
    typeof args[startIdx + 1] === "number" &&
    typeof args[startIdx + 2] === "number"
  ) {
    return {
      vec: toVec3([first, args[startIdx + 1] as number, args[startIdx + 2] as number]),
      nextIdx: startIdx + 3,
    };
  }
  throw new Error(`${fnName}: expected a 3D point [x, y, z], {x, y, z}, or (x, y, z).`);
}

function flattenSdfNodes(
  items: ReadonlyArray<SdfNode | readonly SdfNode[]>,
  fnName: string,
): SdfNode[] {
  const out: SdfNode[] = [];
  for (const item of items) {
    if (Array.isArray(item)) {
      for (const sub of item) {
        if (!isSdfNode(sub)) {
          throw new Error(`${fnName} received a non-SdfNode element inside array.`);
        }
        out.push(sub);
      }
    } else if (isSdfNode(item)) {
      out.push(item);
    } else {
      throw new Error(`${fnName} expects SdfNode arguments (or an array of SdfNodes).`);
    }
  }
  return out;
}

// ---------------- Analytic SDF Primitives ----------------

export function sdfSphere(center: Vec3Input, radius: number): SdfNode;
export function sdfSphere(cx: number, cy: number, cz: number, radius: number): SdfNode;
export function sdfSphere(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.sphere()");
  const [cx, cy, cz] = c.vec;
  const r = Math.max(0.05, Number(args[c.nextIdx]));
  return makeNode(
    { min: [cx - r, cy - r, cz - r], max: [cx + r, cy + r, cz + r] },
    (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r,
  );
}

export function sdfBox(center: Vec3Input, halfExtents: Vec3Input): SdfNode;
export function sdfBox(
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
): SdfNode;
export function sdfBox(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.box()");
  const h = parseSdfPointArg(args, c.nextIdx, "sdf.box() halfExtents");
  const [cx, cy, cz] = c.vec;
  const [hx, hy, hz] = h.vec.map((v) => Math.max(0.05, v)) as [number, number, number];
  return makeNode(
    { min: [cx - hx, cy - hy, cz - hz], max: [cx + hx, cy + hy, cz + hz] },
    (x, y, z) => {
      const qx = Math.abs(x - cx) - hx;
      const qy = Math.abs(y - cy) - hy;
      const qz = Math.abs(z - cz) - hz;
      const outLen = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
      const inDist = Math.min(Math.max(qx, qy, qz), 0);
      return outLen + inDist;
    },
  );
}

export function sdfFromBounds(p1: Vec3Input, p2: Vec3Input): SdfNode;
export function sdfFromBounds(bounds: BoundsInput): SdfNode;
export function sdfFromBounds(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
): SdfNode;
export function sdfFromBounds(...args: unknown[]): SdfNode {
  let box: BoundingBox;
  if (args.length === 1) {
    box = parseBoundsInput(args[0] as BoundsInput, "sdf.fromBounds()");
  } else if (args.length === 6) {
    box = parseBoundsInput(
      args as unknown as readonly [number, number, number, number, number, number],
      "sdf.fromBounds()",
    );
  } else {
    const a = parseSdfPointArg(args, 0, "sdf.fromBounds() p1");
    const b = parseSdfPointArg(args, a.nextIdx, "sdf.fromBounds() p2");
    box = parseBoundsInput([a.vec, b.vec], "sdf.fromBounds()");
  }
  const [minX, minY, minZ] = box.min;
  const [maxX, maxY, maxZ] = box.max;
  return sdfBox(
    [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    [(maxX - minX + 1) * 0.5, (maxY - minY + 1) * 0.5, (maxZ - minZ + 1) * 0.5],
  );
}

export function sdfRoundBox(center: Vec3Input, halfExtents: Vec3Input, radius: number): SdfNode;
export function sdfRoundBox(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.roundBox()");
  const h = parseSdfPointArg(args, c.nextIdx, "sdf.roundBox() halfExtents");
  const [cx, cy, cz] = c.vec;
  const [hx, hy, hz] = h.vec.map((v) => Math.max(0.1, v)) as [number, number, number];
  const r = clamp(Number(args[h.nextIdx] ?? 1), 0, Math.min(hx, hy, hz) - 0.02);
  const ix = hx - r;
  const iy = hy - r;
  const iz = hz - r;
  return makeNode(
    { min: [cx - hx, cy - hy, cz - hz], max: [cx + hx, cy + hy, cz + hz] },
    (x, y, z) => {
      const qx = Math.abs(x - cx) - ix;
      const qy = Math.abs(y - cy) - iy;
      const qz = Math.abs(z - cz) - iz;
      const outLen = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
      const inDist = Math.min(Math.max(qx, qy, qz), 0);
      return outLen + inDist - r;
    },
  );
}

/**
 * Gradient-corrected ellipsoid SDF (Quilez formulation) so smooth CSG and shell
 * operations preserve uniform world-space thickness across highly anisotropic axes.
 */
export function sdfEllipsoid(center: Vec3Input, radii: Vec3Input): SdfNode;
export function sdfEllipsoid(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): SdfNode;
export function sdfEllipsoid(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.ellipsoid()");
  const r = parseSdfPointArg(args, c.nextIdx, "sdf.ellipsoid() radii");
  const [cx, cy, cz] = c.vec;
  const [rx, ry, rz] = r.vec.map((v) => Math.max(0.1, v)) as [number, number, number];
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const rz2 = rz * rz;
  return makeNode(
    { min: [cx - rx, cy - ry, cz - rz], max: [cx + rx, cy + ry, cz + rz] },
    (x, y, z) => {
      const px = x - cx;
      const py = y - cy;
      const pz = z - cz;
      const k0 = Math.hypot(px / rx, py / ry, pz / rz);
      if (k0 < 1e-6) return -Math.min(rx, ry, rz);
      const k1 = Math.hypot(px / rx2, py / ry2, pz / rz2);
      return (k0 * (k0 - 1.0)) / Math.max(k1, 1e-6);
    },
  );
}

export function sdfCapsule(a: Vec3Input, b: Vec3Input, radius: number): SdfNode;
export function sdfCapsule(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
): SdfNode;
export function sdfCapsule(...args: unknown[]): SdfNode {
  const pa = parseSdfPointArg(args, 0, "sdf.capsule() a");
  const pb = parseSdfPointArg(args, pa.nextIdx, "sdf.capsule() b");
  const [ax, ay, az] = pa.vec;
  const [bx, by, bz] = pb.vec;
  const r = Math.max(0.05, Number(args[pb.nextIdx]));
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baLen2 = bax * bax + bay * bay + baz * baz;
  return makeNode(
    {
      min: [Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.min(az, bz) - r],
      max: [Math.max(ax, bx) + r, Math.max(ay, by) + r, Math.max(az, bz) + r],
    },
    (x, y, z) => {
      const pax = x - ax;
      const pay = y - ay;
      const paz = z - az;
      const h = baLen2 > 1e-8 ? clamp((pax * bax + pay * bay + paz * baz) / baLen2, 0, 1) : 0;
      return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
    },
  );
}

export function sdfTaperedCapsule(
  a: Vec3Input,
  b: Vec3Input,
  radiusA: number,
  radiusB: number,
): SdfNode;
export function sdfTaperedCapsule(...args: unknown[]): SdfNode {
  const pa = parseSdfPointArg(args, 0, "sdf.taperedCapsule() a");
  const pb = parseSdfPointArg(args, pa.nextIdx, "sdf.taperedCapsule() b");
  const [ax, ay, az] = pa.vec;
  const [bx, by, bz] = pb.vec;
  const ra = Math.max(0.05, Number(args[pb.nextIdx]));
  const rb = Math.max(0.05, Number(args[pb.nextIdx + 1] ?? ra));
  const rMax = Math.max(ra, rb);
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baLen2 = bax * bax + bay * bay + baz * baz;
  return makeNode(
    {
      min: [Math.min(ax, bx) - rMax, Math.min(ay, by) - rMax, Math.min(az, bz) - rMax],
      max: [Math.max(ax, bx) + rMax, Math.max(ay, by) + rMax, Math.max(az, bz) + rMax],
    },
    (x, y, z) => {
      const pax = x - ax;
      const pay = y - ay;
      const paz = z - az;
      const h = baLen2 > 1e-8 ? clamp((pax * bax + pay * bay + paz * baz) / baLen2, 0, 1) : 0;
      const r = lerp(ra, rb, h);
      return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
    },
  );
}

export function sdfCylinder(
  center: Vec3Input,
  radius: number,
  height: number,
  axis?: Axis3,
): SdfNode;
export function sdfCylinder(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  height: number,
  axis?: Axis3,
): SdfNode;
export function sdfCylinder(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.cylinder()");
  const [cx, cy, cz] = c.vec;
  const r = Math.max(0.05, Number(args[c.nextIdx]));
  const hh = Math.max(0.05, Number(args[c.nextIdx + 1]) * 0.5);
  const axisArg = args[c.nextIdx + 2];
  const axis: Axis3 = axisArg === "x" || axisArg === "z" ? axisArg : "y";

  const bounds: BoundingBox =
    axis === "x"
      ? { min: [cx - hh, cy - r, cz - r], max: [cx + hh, cy + r, cz + r] }
      : axis === "z"
        ? { min: [cx - r, cy - r, cz - hh], max: [cx + r, cy + r, cz + hh] }
        : { min: [cx - r, cy - hh, cz - r], max: [cx + r, cy + hh, cz + r] };

  return makeNode(bounds, (x, y, z) => {
    const px = x - cx;
    const py = y - cy;
    const pz = z - cz;
    const radial =
      axis === "x" ? Math.hypot(py, pz) : axis === "z" ? Math.hypot(px, py) : Math.hypot(px, pz);
    const axial = axis === "x" ? Math.abs(px) : axis === "z" ? Math.abs(pz) : Math.abs(py);
    const dx = radial - r;
    const dy = axial - hh;
    return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  });
}

export function sdfCone(
  baseCenter: Vec3Input,
  radius: number,
  height: number,
  topRadius?: number,
): SdfNode;
export function sdfCone(
  cx: number,
  by: number,
  cz: number,
  radius: number,
  height: number,
  topRadius?: number,
): SdfNode;
export function sdfCone(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.cone()");
  const [cx, by, cz] = c.vec;
  const r1 = Math.max(0.05, Number(args[c.nextIdx]));
  const h = Math.max(0.1, Number(args[c.nextIdx + 1]));
  const r2 = Math.max(0, Number(args[c.nextIdx + 2] ?? 0));
  const rMax = Math.max(r1, r2);
  const hh = h * 0.5;
  const midY = by + hh;

  return makeNode(
    { min: [cx - rMax, by, cz - rMax], max: [cx + rMax, by + h, cz + rMax] },
    (x, y, z) => {
      const qx = Math.hypot(x - cx, z - cz);
      const qy = y - midY;
      const k1x = r2;
      const k1y = hh;
      const k2x = r2 - r1;
      const k2y = 2 * hh;
      const cax = qx - Math.min(qx, qy < 0 ? r1 : r2);
      const cay = Math.abs(qy) - hh;
      const denom = k2x * k2x + k2y * k2y || 1;
      const t = clamp(((k1x - qx) * k2x + (k1y - qy) * k2y) / denom, 0, 1);
      const cbx = qx - k1x + k2x * t;
      const cby = qy - k1y + k2y * t;
      const s = cbx < 0 && cay < 0 ? -1 : 1;
      return s * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby));
    },
  );
}

export function sdfTorus(
  center: Vec3Input,
  majorR: number,
  minorR: number,
  axis?: Axis3,
): SdfNode;
export function sdfTorus(
  cx: number,
  cy: number,
  cz: number,
  majorR: number,
  minorR: number,
  axis?: Axis3,
): SdfNode;
export function sdfTorus(...args: unknown[]): SdfNode {
  const c = parseSdfPointArg(args, 0, "sdf.torus()");
  const [cx, cy, cz] = c.vec;
  const R = Math.max(0.05, Number(args[c.nextIdx]));
  const r = Math.max(0.05, Number(args[c.nextIdx + 1]));
  const axisArg = args[c.nextIdx + 2];
  const axis: Axis3 = axisArg === "x" || axisArg === "z" ? axisArg : "y";
  const span = R + r;
  const bounds: BoundingBox =
    axis === "x"
      ? { min: [cx - r, cy - span, cz - span], max: [cx + r, cy + span, cz + span] }
      : axis === "z"
        ? { min: [cx - span, cy - span, cz - r], max: [cx + span, cy + span, cz + r] }
        : { min: [cx - span, cy - r, cz - span], max: [cx + span, cy + r, cz + span] };

  return makeNode(bounds, (x, y, z) => {
    const px = x - cx;
    const py = y - cy;
    const pz = z - cz;
    const radial =
      axis === "x" ? Math.hypot(py, pz) : axis === "z" ? Math.hypot(px, py) : Math.hypot(px, pz);
    const axial = axis === "x" ? px : axis === "z" ? pz : py;
    return Math.hypot(radial - R, axial) - r;
  });
}

/**
 * Half-space plane SDF passing through `point` with outward unit `normal`
 * (`dot(p - point, normal) <= 0` is inside; compose with `sdf.intersect(dome, sdf.plane(...))` to slice domes/arches).
 */
export function sdfPlane(point: Vec3Input, normal: Vec3Input, extent = 256): SdfNode {
  const [px, py, pz] = toVec3(point);
  const [nx, ny, nz] = norm3(toVec3(normal), [0, 1, 0]);
  const e = Math.max(16, Number(extent));
  return makeNode(
    { min: [px - e, py - e, pz - e], max: [px + e, py + e, pz + e] },
    (x, y, z) => (x - px) * nx + (y - py) * ny + (z - pz) * nz,
  );
}

// ---------------- CSG & Smooth Boolean Operators ----------------

export function sdfUnion(...items: ReadonlyArray<SdfNode | readonly SdfNode[]>): SdfNode {
  const nodes = flattenSdfNodes(items, "sdf.union()");
  if (nodes.length === 0) throw new Error("sdf.union() requires at least one SdfNode.");
  if (nodes.length === 1) return nodes[0]!;
  let bounds = nodes[0]!.bounds;
  for (let i = 1; i < nodes.length; i++) bounds = unionBBox(bounds, nodes[i]!.bounds);
  return makeNode(bounds, (x, y, z) => {
    let d = nodes[0]!.eval(x, y, z);
    for (let i = 1; i < nodes.length; i++) {
      const v = nodes[i]!.eval(x, y, z);
      if (v < d) d = v;
    }
    return d;
  });
}

export function sdfIntersect(...items: ReadonlyArray<SdfNode | readonly SdfNode[]>): SdfNode {
  const nodes = flattenSdfNodes(items, "sdf.intersect()");
  if (nodes.length === 0) throw new Error("sdf.intersect() requires at least one SdfNode.");
  if (nodes.length === 1) return nodes[0]!;
  let bounds = nodes[0]!.bounds;
  for (let i = 1; i < nodes.length; i++) {
    bounds = intersectBBox(bounds, nodes[i]!.bounds);
  }
  return makeNode(bounds, (x, y, z) => {
    let d = nodes[0]!.eval(x, y, z);
    for (let i = 1; i < nodes.length; i++) {
      const v = nodes[i]!.eval(x, y, z);
      if (v > d) d = v;
    }
    return d;
  });
}

export function sdfSubtract(
  base: SdfNode,
  ...cutterItems: ReadonlyArray<SdfNode | readonly SdfNode[]>
): SdfNode {
  if (!isSdfNode(base)) throw new Error("sdf.subtract() requires a base SdfNode as first argument.");
  const cutters = flattenSdfNodes(cutterItems, "sdf.subtract()");
  if (cutters.length === 0) return base;
  return makeNode(base.bounds, (x, y, z) => {
    let d = base.eval(x, y, z);
    for (let i = 0; i < cutters.length; i++) {
      const c = -cutters[i]!.eval(x, y, z);
      if (c > d) d = c;
    }
    return d;
  });
}

function smoothUnionPair(a: SdfNode, b: SdfNode, k: number): SdfNode {
  const s = Math.max(0.01, Number(k));
  const bounds = expandBBox(unionBBox(a.bounds, b.bounds), s * 0.5 + 0.5);
  return makeNode(bounds, (x, y, z) => {
    const da = a.eval(x, y, z);
    const db = b.eval(x, y, z);
    const h = clamp(0.5 + (0.5 * (db - da)) / s, 0, 1);
    return lerp(db, da, h) - s * h * (1 - h);
  });
}

export function sdfSmoothUnion(a: SdfNode, b: SdfNode, k?: number): SdfNode;
export function sdfSmoothUnion(nodes: readonly SdfNode[], k?: number): SdfNode;
export function sdfSmoothUnion(...args: unknown[]): SdfNode {
  if (Array.isArray(args[0])) {
    const list = flattenSdfNodes([args[0] as readonly SdfNode[]], "sdf.smoothUnion()");
    if (list.length === 0) throw new Error("sdf.smoothUnion() array must contain at least one SdfNode.");
    const k = typeof args[1] === "number" ? args[1] : 2.0;
    let acc = list[0]!;
    for (let i = 1; i < list.length; i++) {
      acc = smoothUnionPair(acc, list[i]!, k);
    }
    return acc;
  }
  const last = args[args.length - 1];
  const hasTrailingK = typeof last === "number";
  const k = hasTrailingK ? last : 2.0;
  const nodeArgs = (hasTrailingK ? args.slice(0, -1) : args) as ReadonlyArray<
    SdfNode | readonly SdfNode[]
  >;
  const list = flattenSdfNodes(nodeArgs, "sdf.smoothUnion()");
  if (list.length === 0) throw new Error("sdf.smoothUnion() requires at least one SdfNode.");
  let acc = list[0]!;
  for (let i = 1; i < list.length; i++) {
    acc = smoothUnionPair(acc, list[i]!, k);
  }
  return acc;
}

export function sdfSmoothSubtract(base: SdfNode, cutter: SdfNode, k = 1.5): SdfNode {
  const s = Math.max(0.01, Number(k));
  return makeNode(base.bounds, (x, y, z) => {
    const d1 = base.eval(x, y, z);
    const d2 = cutter.eval(x, y, z);
    const h = clamp(0.5 - (0.5 * (d1 + d2)) / s, 0, 1);
    return lerp(d1, -d2, h) + s * h * (1 - h);
  });
}

export function sdfSmoothIntersect(a: SdfNode, b: SdfNode, k = 1.5): SdfNode {
  const s = Math.max(0.01, Number(k));
  const bounds = expandBBox(unionBBox(a.bounds, b.bounds), 0.5);
  return makeNode(bounds, (x, y, z) => {
    const d1 = a.eval(x, y, z);
    const d2 = b.eval(x, y, z);
    const h = clamp(0.5 - (0.5 * (d2 - d1)) / s, 0, 1);
    return lerp(d2, d1, h) + s * h * (1 - h);
  });
}

/** Convert a solid SDF into a hollow shell of wall `thickness` (onion operator). */
export function sdfShell(node: SdfNode, thickness = 1.5): SdfNode {
  const halfT = Math.max(0.4, Number(thickness) * 0.5);
  return makeNode(
    expandBBox(node.bounds, halfT),
    (x, y, z) => Math.abs(node.eval(x, y, z)) - halfT,
  );
}

export function sdfRound(node: SdfNode, radius: number): SdfNode {
  const r = Number(radius);
  return makeNode(expandBBox(node.bounds, Math.max(0, r)), (x, y, z) => node.eval(x, y, z) - r);
}

// ---------------- Domain Transforms & Procedural Deformations ----------------

export function sdfTranslate(node: SdfNode, delta: Vec3Input): SdfNode;
export function sdfTranslate(node: SdfNode, dx: number, dy: number, dz: number): SdfNode;
export function sdfTranslate(node: SdfNode, ...rest: unknown[]): SdfNode {
  const d = parseSdfPointArg(rest, 0, "sdf.translate() delta");
  const [dx, dy, dz] = d.vec;
  return makeNode(
    {
      min: [node.bounds.min[0] + dx, node.bounds.min[1] + dy, node.bounds.min[2] + dz],
      max: [node.bounds.max[0] + dx, node.bounds.max[1] + dy, node.bounds.max[2] + dz],
    },
    (x, y, z) => node.eval(x - dx, y - dy, z - dz),
  );
}

export function sdfScale(node: SdfNode, factor: number): SdfNode {
  const s = Math.max(0.05, Number(factor));
  return makeNode(
    {
      min: [node.bounds.min[0] * s, node.bounds.min[1] * s, node.bounds.min[2] * s],
      max: [node.bounds.max[0] * s, node.bounds.max[1] * s, node.bounds.max[2] * s],
    },
    (x, y, z) => node.eval(x / s, y / s, z / s) * s,
  );
}

export function sdfRotateAxis(
  node: SdfNode,
  axis: Axis3,
  angleDeg: number,
  pivot: Vec3Input = [0, 0, 0],
): SdfNode {
  const [px, py, pz] = toVec3(pivot);
  const rad = (Number(angleDeg) * Math.PI) / 180;
  const unitAxis: Vec3 = axis === "x" ? [1, 0, 0] : axis === "z" ? [0, 0, 1] : [0, 1, 0];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const xs = [node.bounds.min[0], node.bounds.max[0]];
  const ys = [node.bounds.min[1], node.bounds.max[1]];
  const zs = [node.bounds.min[2], node.bounds.max[2]];
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const r = rotateAroundAxis([x - px, y - py, z - pz], unitAxis, rad);
        const wx = r[0] + px;
        const wy = r[1] + py;
        const wz = r[2] + pz;
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wz < minZ) minZ = wz;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }

  return makeNode({ min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }, (x, y, z) => {
    const inv = rotateAroundAxis([x - px, y - py, z - pz], unitAxis, -rad);
    return node.eval(inv[0] + px, inv[1] + py, inv[2] + pz);
  });
}

export function sdfRotateY(
  node: SdfNode,
  angleDeg: number,
  pivot: Vec3Input = [0, 0, 0],
): SdfNode {
  return sdfRotateAxis(node, "y", angleDeg, pivot);
}

/** Symmetric reflection union across `x = originX`. */
export function sdfMirrorX(node: SdfNode, originX = 0): SdfNode {
  const ox = Number(originX);
  const rx0 = 2 * ox - node.bounds.max[0];
  const rx1 = 2 * ox - node.bounds.min[0];
  const bounds: BoundingBox = {
    min: [Math.min(node.bounds.min[0], rx0), node.bounds.min[1], node.bounds.min[2]],
    max: [Math.max(node.bounds.max[0], rx1), node.bounds.max[1], node.bounds.max[2]],
  };
  return makeNode(bounds, (x, y, z) => Math.min(node.eval(x, y, z), node.eval(2 * ox - x, y, z)));
}

/** Symmetric reflection union across `z = originZ`. */
export function sdfMirrorZ(node: SdfNode, originZ = 0): SdfNode {
  const oz = Number(originZ);
  const rz0 = 2 * oz - node.bounds.max[2];
  const rz1 = 2 * oz - node.bounds.min[2];
  const bounds: BoundingBox = {
    min: [node.bounds.min[0], node.bounds.min[1], Math.min(node.bounds.min[2], rz0)],
    max: [node.bounds.max[0], node.bounds.max[1], Math.max(node.bounds.max[2], rz1)],
  };
  return makeNode(bounds, (x, y, z) => Math.min(node.eval(x, y, z), node.eval(x, y, 2 * oz - z)));
}

export function sdfPolarRepeat(
  node: SdfNode,
  count: number,
  center: Vec3Input = [0, 0, 0],
): SdfNode {
  const n = clamp(Math.floor(count), 1, 64);
  if (n <= 1) return node;
  const [cx, , cz] = toVec3(center);

  const midX = (node.bounds.min[0] + node.bounds.max[0]) * 0.5 - cx;
  const midZ = (node.bounds.min[2] + node.bounds.max[2]) * 0.5 - cz;
  const refAngle = Math.atan2(midZ, midX);
  const sector = (2 * Math.PI) / n;

  let maxRadial = 0;
  for (const bx of [node.bounds.min[0], node.bounds.max[0]]) {
    for (const bz of [node.bounds.min[2], node.bounds.max[2]]) {
      const r = Math.hypot(bx - cx, bz - cz);
      if (r > maxRadial) maxRadial = r;
    }
  }

  return makeNode(
    {
      min: [cx - maxRadial, node.bounds.min[1], cz - maxRadial],
      max: [cx + maxRadial, node.bounds.max[1], cz + maxRadial],
    },
    (x, y, z) => {
      const dx = x - cx;
      const dz = z - cz;
      const r = Math.hypot(dx, dz);
      let rel = Math.atan2(dz, dx) - refAngle;
      rel = rel - sector * Math.round(rel / sector);
      const foldedAngle = refAngle + rel;
      return node.eval(cx + r * Math.cos(foldedAngle), y, cz + r * Math.sin(foldedAngle));
    },
  );
}

export function sdfTwist(
  node: SdfNode,
  degPerBlock: number,
  center: Vec3Input = [0, 0, 0],
): SdfNode {
  const [cx, cy, cz] = toVec3(center);
  const radPerBlock = (Number(degPerBlock) * Math.PI) / 180;
  let maxRadial = 0;
  for (const bx of [node.bounds.min[0], node.bounds.max[0]]) {
    for (const bz of [node.bounds.min[2], node.bounds.max[2]]) {
      const r = Math.hypot(bx - cx, bz - cz);
      if (r > maxRadial) maxRadial = r;
    }
  }
  return makeNode(
    {
      min: [cx - maxRadial, node.bounds.min[1], cz - maxRadial],
      max: [cx + maxRadial, node.bounds.max[1], cz + maxRadial],
    },
    (x, y, z) => {
      const a = -(y - cy) * radPerBlock;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const dx = x - cx;
      const dz = z - cz;
      return node.eval(cx + dx * c - dz * s, y, cz + dx * s + dz * c);
    },
  );
}

export function sdfDisplace(
  node: SdfNode,
  amplitude: number,
  frequency = 0.12,
  octaves = 3,
  seed = 1337,
): SdfNode {
  const amp = Number(amplitude);
  const freq = Math.max(0.001, Number(frequency));
  return makeNode(expandBBox(node.bounds, Math.abs(amp) + 0.5), (x, y, z) => {
    const base = node.eval(x, y, z);
    if (Math.abs(base) > Math.abs(amp) + 2.0) return base;
    return base + amp * fbm3D(x * freq, y * freq, z * freq, octaves, 2.02, 0.5, seed);
  });
}

// ---------------- Narrow-Band Voxelization & Stair/Slab Fitting ----------------

export type SdfShaderOutput =
  | string
  | { readonly type: string; readonly state?: BlockState }
  | null;

export type SdfShadeContext = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dist: number;
  readonly normal: Vec3;
  readonly ao: number;
  readonly heightNorm: number;
};

export type SdfMaterialSpec =
  | string
  | readonly string[]
  | MaterialRamp
  | ((ctx: SdfShadeContext) => SdfShaderOutput);

export type SdfVoxelizeOptions = {
  /** Block ID, preset ramp name, array of block IDs, MaterialRamp, or per-voxel shader callback. */
  readonly material?: SdfMaterialSpec;
  readonly palette?: SdfMaterialSpec;
  readonly block?: SdfMaterialSpec;
  readonly type?: SdfMaterialSpec;
  /** Automatically fit matching `_stairs` and `_slab` blocks to sloped outer surfaces (default false). */
  readonly fitSubBlocks?: boolean;
  /** Cull deep interior voxels (`dist < -shellThickness`) to keep large sculptures lightweight (default false). */
  readonly hollow?: boolean;
  /** Wall thickness when `hollow` is true (default 2.0). */
  readonly shellThickness?: number;
  /** Optional element group name (`group` is accepted as an alias). */
  readonly element?: string;
  readonly group?: string;
  /** Optional explicit local clip bounds (`[[x1,y1,z1],[x2,y2,z2]]`, `[x1,y1,z1,x2,y2,z2]`, or `{ min, max }`). */
  readonly clipBounds?: BoundsInput;
  readonly bounds?: BoundsInput;
};

const MAX_SDF_EVAL_CELLS = 2_600_000;

export function stitchPlacedStairs(
  host: VoxelKernelHost,
  placedStairWorldCoords: ReadonlyArray<readonly [number, number, number]>,
): void {
  if (placedStairWorldCoords.length === 0) return;

  const lookup = (wx: number, wy: number, wz: number) => {
    const v = host.getWorldVoxel(wx, wy, wz);
    if (!v) return undefined;
    const isStair = v.type.endsWith("_stairs");
    return {
      isStair,
      facing: v.state?.facing,
      half: v.state?.half,
    };
  };

  for (const [wx, wy, wz] of placedStairWorldCoords) {
    const v = host.getWorldVoxel(wx, wy, wz);
    if (!v || !v.type.endsWith("_stairs")) continue;
    const shape = computeStairCornerShape(wx, wy, wz, v.state?.facing, v.state?.half, lookup);
    if (shape !== (v.state?.shape ?? "straight")) {
      const el = host.getWorldVoxelElement(wx, wy, wz);
      host.placeWorld(wx, wy, wz, v.type, { ...v.state, shape }, el);
    }
  }
}

export function resolveMaterialShader(
  host: VoxelKernelHost,
  spec: SdfMaterialSpec | undefined,
): {
  kind: "single" | "ramp" | "fn";
  singleId?: string;
  singleState?: BlockState;
  ramp?: MaterialRamp;
  fn?: (ctx: SdfShadeContext) => SdfShaderOutput;
} {
  if (spec === undefined) {
    return { kind: "single", singleId: host.validateMaterial("stone") };
  }
  if (typeof spec === "function") {
    return { kind: "fn", fn: spec };
  }
  if (isMaterialRamp(spec)) {
    return { kind: "ramp", ramp: spec };
  }
  if (typeof spec === "string") {
    const presetKey = spec.trim().toLowerCase();
    if (!host.isValidMaterial(presetKey)) {
      try {
        const ramp = createMaterialRamp(host, presetKey);
        if (ramp.materials.length > 1) return { kind: "ramp", ramp };
      } catch {
        // Fall through to standard material validation error with suggestions
      }
    }
    return {
      kind: "single",
      singleId: host.validateMaterial(spec),
      singleState: extractInlineBlockState(spec),
    };
  }
  if (Array.isArray(spec)) {
    return { kind: "ramp", ramp: createMaterialRamp(host, spec) };
  }
  throw new Error("Invalid material specification passed to SDF/curve voxelizer.");
}

function isReadonlyStringArray(val: unknown): val is readonly string[] {
  return Array.isArray(val);
}

export function voxelizeSdf(
  host: VoxelKernelHost,
  node: SdfNode,
  optionsOrMaterial: SdfVoxelizeOptions | SdfMaterialSpec = {},
): { placedCount: number } {
  if (!isSdfNode(node)) {
    throw new Error("sdf.voxelize() requires a valid SdfNode as its first argument.");
  }

  const options: SdfVoxelizeOptions =
    typeof optionsOrMaterial === "string" ||
    typeof optionsOrMaterial === "function" ||
    isReadonlyStringArray(optionsOrMaterial) ||
    isMaterialRamp(optionsOrMaterial)
      ? { material: optionsOrMaterial }
      : optionsOrMaterial;

  const matSpec = options.material ?? options.palette ?? options.block ?? options.type;
  const shader = resolveMaterialShader(host, matSpec);
  const fitSubBlocks = Boolean(options.fitSubBlocks);
  const hollow = Boolean(options.hollow);
  const innerCutoff = hollow ? -Math.max(1.2, Number(options.shellThickness ?? 2.0)) : -Infinity;
  const outerPad = fitSubBlocks ? 0.24 : 0.05;

  let minX = Math.floor(node.bounds.min[0] - 1);
  let minY = Math.floor(node.bounds.min[1] - 1);
  let minZ = Math.floor(node.bounds.min[2] - 1);
  let maxX = Math.ceil(node.bounds.max[0] + 1);
  let maxY = Math.ceil(node.bounds.max[1] + 1);
  let maxZ = Math.ceil(node.bounds.max[2] + 1);

  const rawClip = options.clipBounds ?? options.bounds;
  if (rawClip !== undefined) {
    const clip = parseBoundsInput(rawClip, "sdf.voxelize() clipBounds");
    minX = Math.max(minX, Math.floor(clip.min[0]));
    maxX = Math.min(maxX, Math.ceil(clip.max[0]));
    minY = Math.max(minY, Math.floor(clip.min[1]));
    maxY = Math.min(maxY, Math.ceil(clip.max[1]));
    minZ = Math.max(minZ, Math.floor(clip.min[2]));
    maxZ = Math.min(maxZ, Math.ceil(clip.max[2]));
  }

  const offset = host.getOffset();
  minX = Math.max(minX, -host.maxRange - offset.x);
  maxX = Math.min(maxX, host.maxRange - offset.x);
  minY = Math.max(minY, -host.maxRange - offset.y);
  maxY = Math.min(maxY, host.maxRange - offset.y);
  minZ = Math.max(minZ, -host.maxRange - offset.z);
  maxZ = Math.min(maxZ, host.maxRange - offset.z);

  if (maxX < minX || maxY < minY || maxZ < minZ) return { placedCount: 0 };

  const totalCells = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
  if (totalCells > MAX_SDF_EVAL_CELLS) {
    throw new Error(
      `sdf.voxelize() bounding box (${maxX - minX + 1}x${maxY - minY + 1}x${maxZ - minZ + 1} = ${totalCells} cells) exceeds safety limit (${MAX_SDF_EVAL_CELLS}). Decompose into smaller modules or pass clipBounds.`,
    );
  }

  const prevElement = host.getCurrentElement();
  const targetGroup = options.element ?? options.group;
  if (targetGroup) host.setElementName(targetGroup);

  const familyCache = new Map<string, SubBlockFamily>();
  const getFamily = (fullId: string): SubBlockFamily => {
    let fam = familyCache.get(fullId);
    if (!fam) {
      fam = resolveSubBlockFamily(fullId, (cand) => host.isValidMaterial(cand));
      familyCache.set(fullId, fam);
    }
    return fam;
  };

  const spanY = Math.max(1, maxY - minY);
  const needSurfaceFrame = fitSubBlocks || shader.kind === "ramp" || shader.kind === "fn";
  const eps = 0.5;

  let placedCount = 0;
  const placedStairs: Array<readonly [number, number, number]> = [];

  try {
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          const d = node.eval(x, y, z);
          if (d > outerPad || d < innerCutoff) continue;

          const isSurfaceBand = d > -1.15;
          if (!isSurfaceBand && fitSubBlocks && d <= 0 && shader.kind === "single") {
            host.placeWorld(
              x + offset.x,
              y + offset.y,
              z + offset.z,
              shader.singleId!,
              shader.singleState,
            );
            placedCount++;
            continue;
          }

          let normal: Vec3 = [0, 1, 0];
          let ao = 0.25;
          if (needSurfaceFrame && isSurfaceBand) {
            const dxp = node.eval(x + eps, y, z);
            const dxn = node.eval(x - eps, y, z);
            const dyp = node.eval(x, y + eps, z);
            const dyn = node.eval(x, y - eps, z);
            const dzp = node.eval(x, y, z + eps);
            const dzn = node.eval(x, y, z - eps);
            normal = norm3([dxp - dxn, dyp - dyn, dzp - dzn]);
            const laplacian = (dxp + dxn + dyp + dyn + dzp + dzn - 6 * d) / (eps * eps);
            ao = clamp(0.32 - laplacian * 0.45 - normal[1] * 0.12, 0, 1);
          }

          if (!fitSubBlocks && d > 0) continue;

          const heightNorm = (y - minY) / spanY;
          let blockType: string;
          let explicitState: BlockState | undefined;

          if (shader.kind === "single") {
            blockType = shader.singleId!;
            explicitState = shader.singleState;
          } else if (shader.kind === "ramp") {
            blockType = shader.ramp!.sample({
              x: x + offset.x,
              y: y + offset.y,
              z: z + offset.z,
              ao,
              heightNorm,
            });
          } else {
            const out = shader.fn!({
              x,
              y,
              z,
              dist: d,
              normal,
              ao,
              heightNorm,
            });
            if (!out) continue;
            if (typeof out === "string") {
              blockType = host.validateMaterial(out);
              explicitState = extractInlineBlockState(out);
            } else {
              blockType = host.validateMaterial(out.type);
              explicitState = extractInlineBlockState(out.type, out.state);
            }
          }

          if (fitSubBlocks && isSurfaceBand && !explicitState) {
            const fam = getFamily(blockType);
            const fitted = fitNormalToSubBlock(normal[0], normal[1], normal[2], d, fam);
            if (d > 0 && fitted.type === fam.full) continue;
            const wx = x + offset.x;
            const wy = y + offset.y;
            const wz = z + offset.z;
            host.placeWorld(wx, wy, wz, fitted.type, fitted.state);
            if (fitted.type.endsWith("_stairs")) {
              placedStairs.push([wx, wy, wz]);
            }
            placedCount++;
          } else {
            if (d > 0) continue;
            const wx = x + offset.x;
            const wy = y + offset.y;
            const wz = z + offset.z;
            host.placeWorld(wx, wy, wz, blockType, explicitState);
            if (blockType.endsWith("_stairs")) {
              placedStairs.push([wx, wy, wz]);
            }
            placedCount++;
          }
        }
      }
    }

    if (placedStairs.length > 0) {
      stitchPlacedStairs(host, placedStairs);
    }
  } finally {
    if (targetGroup) host.setElementName(prevElement);
  }

  return { placedCount };
}
