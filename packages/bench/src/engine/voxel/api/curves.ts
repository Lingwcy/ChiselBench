import type { BlockFacing, BlockState } from "../../shared/voxel.ts";
import { extractInlineBlockState } from "./core.ts";
import {
  add3,
  clamp,
  cross3,
  dot3,
  fitNormalToSubBlock,
  len3,
  lerp,
  lerp3,
  norm3,
  resolveSubBlockFamily,
  rotateAroundAxis,
  scale3,
  sub3,
  toVec3,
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
import { stitchPlacedStairs, type SdfShaderOutput } from "./sdf.ts";

export type RMFStation = {
  /** Normalized arc-length parameter in [0, 1]. */
  readonly t: number;
  /** Cumulative arc length in blocks from start of spline. */
  readonly arcLength: number;
  /** 3D position on curve. */
  readonly pos: Vec3;
  /** Unit tangent vector pointing forward along the curve. */
  readonly tangent: Vec3;
  /** Rotation-minimizing unit normal vector (aligned with `upHint` at t=0). */
  readonly normal: Vec3;
  /** Orthonormal unit binormal (`tangent x normal`, right-hand lateral vector). */
  readonly binormal: Vec3;
};

/**
 * Evaluate a centripetal Catmull-Rom spline (alpha = 0.5) through `points`.
 * Guaranteed free of cusps and self-intersections even when control points have uneven spacing.
 */
export function sampleCentripetalCatmullRom(
  controlPoints: readonly Vec3Input[],
  stepSize = 0.35,
  closed = false,
): Vec3[] {
  if (!Array.isArray(controlPoints) || controlPoints.length < 2) {
    throw new Error("Spline requires at least 2 control points (e.g. [[x1,y1,z1], [x2,y2,z2], ...]).");
  }
  const pts = controlPoints.map(toVec3);
  if (pts.length === 2) {
    const dist = len3(sub3(pts[1]!, pts[0]!));
    const steps = Math.max(2, Math.ceil(dist / Math.max(0.1, stepSize)));
    const out: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
      out.push(lerp3(pts[0]!, pts[1]!, i / steps));
    }
    return out;
  }

  const ext: Vec3[] = [];
  if (closed) {
    ext.push(pts[pts.length - 1]!, ...pts, pts[0]!, pts[1]!);
  } else {
    const startGhost = sub3(scale3(pts[0]!, 2), pts[1]!);
    const endGhost = sub3(scale3(pts[pts.length - 1]!, 2), pts[pts.length - 2]!);
    ext.push(startGhost, ...pts, endGhost);
  }

  const out: Vec3[] = [];
  const segCount = ext.length - 3;
  const alpha = 0.5;

  const knot = (ti: number, pa: Vec3, pb: Vec3): number => {
    const d = Math.max(1e-4, len3(sub3(pb, pa)));
    return ti + Math.pow(d, alpha);
  };

  for (let s = 0; s < segCount; s++) {
    const p0 = ext[s]!;
    const p1 = ext[s + 1]!;
    const p2 = ext[s + 2]!;
    const p3 = ext[s + 3]!;

    const t0 = 0;
    const t1 = knot(t0, p0, p1);
    const t2 = knot(t1, p1, p2);
    const t3 = knot(t2, p2, p3);

    const chord = len3(sub3(p2, p1));
    const subSteps = Math.max(2, Math.ceil(chord / Math.max(0.1, stepSize)));
    const startIdx = s === 0 ? 0 : 1;

    for (let k = startIdx; k <= subSteps; k++) {
      const t = lerp(t1, t2, k / subSteps);
      const a1 = add3(scale3(p0, (t1 - t) / (t1 - t0)), scale3(p1, (t - t0) / (t1 - t0)));
      const a2 = add3(scale3(p1, (t2 - t) / (t2 - t1)), scale3(p2, (t - t1) / (t2 - t1)));
      const a3 = add3(scale3(p2, (t3 - t) / (t3 - t2)), scale3(p3, (t - t2) / (t3 - t2)));

      const b1 = add3(scale3(a1, (t2 - t) / (t2 - t0)), scale3(a2, (t - t0) / (t2 - t0)));
      const b2 = add3(scale3(a2, (t3 - t) / (t3 - t1)), scale3(a3, (t - t1) / (t3 - t1)));

      const c = add3(scale3(b1, (t2 - t) / (t2 - t1)), scale3(b2, (t - t1) / (t2 - t1)));
      out.push(c);
    }
  }

  return out;
}

/**
 * Compute Double-Reflection Rotation Minimizing Frames (Wang et al. 2008, ACM TOG)
 * along a sequence of 3D control points. Guaranteed twist-free with zero Frenet 180° flips.
 */
export function computeSplineRMF(
  controlPoints: readonly Vec3Input[],
  options: {
    readonly stepSize?: number;
    readonly closed?: boolean;
    readonly upHint?: Vec3Input;
    readonly twist?: (t: number) => number;
  } = {},
): RMFStation[] {
  const rawPts = sampleCentripetalCatmullRom(
    controlPoints,
    options.stepSize ?? 0.35,
    options.closed ?? false,
  );

  const pts: Vec3[] = [rawPts[0]!];
  for (let i = 1; i < rawPts.length; i++) {
    if (len3(sub3(rawPts[i]!, pts[pts.length - 1]!)) > 1e-4) {
      pts.push(rawPts[i]!);
    }
  }
  if (pts.length < 2) {
    const p = pts[0] ?? [0, 0, 0];
    return [
      {
        t: 0,
        arcLength: 0,
        pos: p,
        tangent: [0, 0, 1],
        normal: [0, 1, 0],
        binormal: [1, 0, 0],
      },
    ];
  }

  const n = pts.length;
  const tangents: Vec3[] = new Array(n);
  const arcLengths = new Float64Array(n);
  let totalLen = 0;

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      totalLen += len3(sub3(pts[i]!, pts[i - 1]!));
      arcLengths[i] = totalLen;
    }
    const prev = pts[Math.max(0, i - 1)]!;
    const next = pts[Math.min(n - 1, i + 1)]!;
    tangents[i] = norm3(sub3(next, prev), [0, 0, 1]);
  }

  const up = options.upHint ? norm3(toVec3(options.upHint), [0, 1, 0]) : ([0, 1, 0] as Vec3);
  const t0 = tangents[0]!;
  let n0Proj = sub3(up, scale3(t0, dot3(up, t0)));
  if (len3(n0Proj) < 1e-4) {
    const alt: Vec3 = Math.abs(t0[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    n0Proj = sub3(alt, scale3(t0, dot3(alt, t0)));
  }
  const normals: Vec3[] = new Array(n);
  const binormals: Vec3[] = new Array(n);
  normals[0] = norm3(n0Proj);
  binormals[0] = norm3(cross3(t0, normals[0]!));

  for (let i = 0; i < n - 1; i++) {
    const v1 = sub3(pts[i + 1]!, pts[i]!);
    const c1 = dot3(v1, v1);
    if (c1 < 1e-10) {
      normals[i + 1] = normals[i]!;
      binormals[i + 1] = binormals[i]!;
      continue;
    }
    const ri = normals[i]!;
    const ti = tangents[i]!;
    const rL = sub3(ri, scale3(v1, (2 / c1) * dot3(v1, ri)));
    const tL = sub3(ti, scale3(v1, (2 / c1) * dot3(v1, ti)));

    const ti1 = tangents[i + 1]!;
    const v2 = sub3(ti1, tL);
    const c2 = dot3(v2, v2);
    const rNextRaw = c2 < 1e-10 ? rL : sub3(rL, scale3(v2, (2 / c2) * dot3(v2, rL)));

    const bNext = norm3(cross3(ti1, rNextRaw));
    const rNext = norm3(cross3(bNext, ti1));
    normals[i + 1] = rNext;
    binormals[i + 1] = bNext;
  }

  const safeLen = Math.max(1e-6, totalLen);
  const stations: RMFStation[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = arcLengths[i]! / safeLen;
    let normal = normals[i]!;
    let binormal = binormals[i]!;
    if (options.twist) {
      const angle = options.twist(t);
      if (Math.abs(angle) > 1e-6) {
        normal = norm3(rotateAroundAxis(normal, tangents[i]!, angle));
        binormal = norm3(cross3(tangents[i]!, normal));
      }
    }
    stations[i] = {
      t,
      arcLength: arcLengths[i]!,
      pos: pts[i]!,
      tangent: tangents[i]!,
      normal,
      binormal,
    };
  }
  return stations;
}

// ---------------- Cross-Section Profiles & Spline Sweeping ----------------

export type SweepProfilePreset =
  | "circle"
  | "oval"
  | "ridged_oval"
  | "diamond"
  | "arch_rib"
  | "flat_deck";

export type SweepProfileSpec = SweepProfilePreset | ((theta: number, t: number) => number);

function evalProfileMultiplier(profile: SweepProfileSpec, theta: number, t: number): number {
  if (typeof profile === "function") {
    return Math.max(0.05, Number(profile(theta, t)));
  }
  switch (profile) {
    case "circle":
      return 1.0;
    case "oval":
      return 1.0 / Math.hypot(Math.cos(theta) / 1.15, Math.sin(theta) / 0.88);
    case "ridged_oval": {
      const dorsal = Math.pow(Math.max(0, Math.cos(theta)), 3) * 0.28;
      const bellyFlatten = theta > 1.8 || theta < -1.8 ? -0.1 : 0;
      return 0.96 + dorsal + bellyFlatten;
    }
    case "diamond": {
      const denom = Math.abs(Math.cos(theta)) + Math.abs(Math.sin(theta));
      return 1.15 / Math.max(0.5, denom);
    }
    case "arch_rib": {
      return 0.92 + 0.14 * Math.cos(4 * theta);
    }
    case "flat_deck": {
      const ny = Math.abs(Math.cos(theta)) / 0.34;
      const bx = Math.abs(Math.sin(theta)) / 1.0;
      return 1.0 / Math.max(ny, bx, 0.25);
    }
  }
}

export type CurveShadeContext = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly t: number;
  readonly arcLength: number;
  readonly theta: number;
  readonly rNorm: number;
  readonly normal: Vec3;
};

export type CurveMaterialSpec =
  | string
  | readonly string[]
  | MaterialRamp
  | ((ctx: CurveShadeContext) => SdfShaderOutput);

export type SweepSplineOptions = {
  readonly points?: readonly Vec3Input[];
  readonly controlPoints?: readonly Vec3Input[];
  readonly path?: readonly Vec3Input[];
  /** Constant radius or envelope `radius(t)` for `t in [0, 1]`. */
  readonly radius?: number | ((t: number) => number);
  readonly r?: number | ((t: number) => number);
  readonly thickness?: number | ((t: number) => number);
  /** Built-in profile preset or custom polar multiplier `(theta, t) => mult` (default "circle"). */
  readonly profile?: SweepProfileSpec;
  readonly scaleN?: number;
  readonly scaleB?: number;
  /** Block ID, preset ramp name, array of block IDs, MaterialRamp, or per-voxel shader callback. */
  readonly material?: CurveMaterialSpec;
  readonly palette?: CurveMaterialSpec;
  readonly block?: CurveMaterialSpec;
  readonly type?: CurveMaterialSpec;
  /** Fit directional `_stairs` and `_slab` blocks on outer curved slopes (default false). */
  readonly fitSubBlocks?: boolean;
  /** Make tube hollow with `wallThickness` (default false). */
  readonly hollow?: boolean;
  readonly wallThickness?: number;
  readonly closed?: boolean;
  readonly upHint?: Vec3Input;
  readonly twist?: (t: number) => number;
  readonly element?: string;
  readonly group?: string;
};

type BestCurveSample = {
  signedDist: number;
  stationIdx: number;
  localN: number;
  localB: number;
  theta: number;
  rNorm: number;
};

function isReadonlyVec3Array(
  val: SweepSplineOptions | DecorateSplineOptions | readonly Vec3Input[],
): val is readonly Vec3Input[] {
  return Array.isArray(val);
}

/**
 * Sweep a 2D profile along a twist-free 3D RMF spline using segment-local AABB
 * acceleration. Supports both `sweepSpline({ points, radius, material, ... })`
 * and positional `sweepSpline(points, radius, materialOrOptions?)`.
 */
export function sweepSplineRMF(
  host: VoxelKernelHost,
  optionsOrPoints: SweepSplineOptions | readonly Vec3Input[],
  maybeRadius?: number | ((t: number) => number),
  maybeMaterialOrOpts?: CurveMaterialSpec | Omit<SweepSplineOptions, "points" | "radius">,
): { placedCount: number; stations: RMFStation[] } {
  let options: SweepSplineOptions;
  if (isReadonlyVec3Array(optionsOrPoints)) {
    const extra =
      typeof maybeMaterialOrOpts === "object" &&
      maybeMaterialOrOpts !== null &&
      !Array.isArray(maybeMaterialOrOpts) &&
      !isMaterialRamp(maybeMaterialOrOpts)
        ? (maybeMaterialOrOpts as Omit<SweepSplineOptions, "points" | "radius">)
        : { material: maybeMaterialOrOpts as CurveMaterialSpec | undefined };
    options = {
      ...extra,
      points: optionsOrPoints,
      radius: maybeRadius ?? 1.5,
    };
  } else {
    options = optionsOrPoints;
  }

  const pts = options.points ?? options.controlPoints ?? options.path;
  if (!pts || !Array.isArray(pts)) {
    throw new Error("curves.sweepSpline() requires `points: [[x,y,z], ...]`.");
  }

  const stations = computeSplineRMF(pts, {
    stepSize: 0.4,
    closed: options.closed,
    upHint: options.upHint,
    twist: options.twist,
  });

  const rawRadius = options.radius ?? options.r ?? options.thickness ?? 1.5;
  const radiusFn =
    typeof rawRadius === "function"
      ? rawRadius
      : () => Math.max(0.25, Number(rawRadius));
  const profile: SweepProfileSpec = options.profile ?? "circle";
  const scaleN = Math.max(0.1, Number(options.scaleN ?? 1.0));
  const scaleB = Math.max(0.1, Number(options.scaleB ?? 1.0));
  const fitSubBlocks = Boolean(options.fitSubBlocks);
  const hollow = Boolean(options.hollow);
  const innerCutoff = hollow ? -Math.max(1.15, Number(options.wallThickness ?? 1.8)) : -Infinity;
  const outerPad = fitSubBlocks ? 0.25 : 0.04;

  const matInput =
    options.material ?? options.palette ?? options.block ?? options.type ?? "stone";
  let singleId: string | undefined;
  let singleState: BlockState | undefined;
  let ramp: MaterialRamp | undefined;
  let customFn: ((ctx: CurveShadeContext) => SdfShaderOutput) | undefined;

  if (typeof matInput === "function") {
    customFn = matInput;
  } else if (isMaterialRamp(matInput)) {
    ramp = matInput;
  } else if (typeof matInput === "string") {
    const key = matInput.trim().toLowerCase();
    if (!host.isValidMaterial(key)) {
      try {
        const candidate = createMaterialRamp(host, key);
        if (candidate.materials.length > 1) ramp = candidate;
      } catch {
        // Validate below for helpful error message
      }
    }
    if (!ramp) {
      singleId = host.validateMaterial(matInput);
      singleState = extractInlineBlockState(matInput);
    }
  } else {
    ramp = createMaterialRamp(host, matInput);
  }

  const samples = new Map<string, { x: number; y: number; z: number; sample: BestCurveSample }>();
  const offset = host.getOffset();
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]!;
    const baseR = Math.max(0.15, radiusFn(st.t));
    const reach = Math.ceil(baseR * Math.max(scaleN, scaleB) * 1.45 + 1.5);
    const sx0 = Math.max(-host.maxRange - offset.x, Math.floor(st.pos[0] - reach));
    const sx1 = Math.min(host.maxRange - offset.x, Math.ceil(st.pos[0] + reach));
    const sy0 = Math.max(-host.maxRange - offset.y, Math.floor(st.pos[1] - reach));
    const sy1 = Math.min(host.maxRange - offset.y, Math.ceil(st.pos[1] + reach));
    const sz0 = Math.max(-host.maxRange - offset.z, Math.floor(st.pos[2] - reach));
    const sz1 = Math.min(host.maxRange - offset.z, Math.ceil(st.pos[2] + reach));

    for (let x = sx0; x <= sx1; x++) {
      const dx = x - st.pos[0];
      for (let y = sy0; y <= sy1; y++) {
        const dy = y - st.pos[1];
        for (let z = sz0; z <= sz1; z++) {
          const dz = z - st.pos[2];
          const along = dx * st.tangent[0] + dy * st.tangent[1] + dz * st.tangent[2];
          const isEnd = i === 0 || i === stations.length - 1;
          if (!isEnd && Math.abs(along) > 0.72) continue;
          if (isEnd && Math.abs(along) > baseR + 1.0) continue;

          const ln = (dx * st.normal[0] + dy * st.normal[1] + dz * st.normal[2]) / scaleN;
          const lb = (dx * st.binormal[0] + dy * st.binormal[1] + dz * st.binormal[2]) / scaleB;
          const theta = Math.atan2(lb, ln);
          const profR = baseR * evalProfileMultiplier(profile, theta, st.t);
          const radial = Math.hypot(ln, lb);

          const capOverflow =
            i === 0 && along < 0
              ? -along
              : i === stations.length - 1 && along > 0
                ? along
                : 0;
          const effDist =
            capOverflow > 0
              ? Math.hypot(Math.max(0, radial), capOverflow) - profR
              : (radial - profR) * Math.min(scaleN, scaleB);

          if (effDist > outerPad + 0.6) continue;

          const key = `${x},${y},${z}`;
          const prev = samples.get(key);
          if (!prev || effDist < prev.sample.signedDist) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            samples.set(key, {
              x,
              y,
              z,
              sample: {
                signedDist: effDist,
                stationIdx: i,
                localN: ln * scaleN,
                localB: lb * scaleB,
                theta,
                rNorm: profR > 1e-5 ? radial / profR : 0,
              },
            });
          }
        }
      }
    }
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
  let placedCount = 0;
  const placedStairs: Array<readonly [number, number, number]> = [];

  try {
    for (const { x, y, z, sample } of samples.values()) {
      const d = sample.signedDist;
      if (d > outerPad || d < innerCutoff) continue;

      const st = stations[sample.stationIdx]!;
      const radialWorld = add3(
        scale3(st.normal, sample.localN / (scaleN * scaleN)),
        scale3(st.binormal, sample.localB / (scaleB * scaleB)),
      );
      const outwardNormal = norm3(radialWorld, st.normal);

      let blockType: string;
      let explicitState: BlockState | undefined;

      if (singleId) {
        blockType = singleId;
        explicitState = singleState;
      } else if (ramp) {
        const ao = clamp(0.35 - outwardNormal[1] * 0.25, 0, 1);
        blockType = ramp.sample({
          x: x + offset.x,
          y: y + offset.y,
          z: z + offset.z,
          ao,
          heightNorm: (y - minY) / spanY,
        });
      } else {
        const out = customFn!({
          x,
          y,
          z,
          t: st.t,
          arcLength: st.arcLength,
          theta: sample.theta,
          rNorm: sample.rNorm,
          normal: outwardNormal,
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

      const isSurfaceBand = d > -1.05;
      if (fitSubBlocks && isSurfaceBand && !explicitState) {
        const fam = getFamily(blockType);
        const fitted = fitNormalToSubBlock(
          outwardNormal[0],
          outwardNormal[1],
          outwardNormal[2],
          d,
          fam,
        );
        if (d > 0 && fitted.type === fam.full) continue;
        const wx = x + offset.x;
        const wy = y + offset.y;
        const wz = z + offset.z;
        host.placeWorld(wx, wy, wz, fitted.type, fitted.state);
        if (fitted.type.endsWith("_stairs")) placedStairs.push([wx, wy, wz]);
        placedCount++;
      } else {
        if (d > 0) continue;
        const wx = x + offset.x;
        const wy = y + offset.y;
        const wz = z + offset.z;
        host.placeWorld(wx, wy, wz, blockType, explicitState);
        if (blockType.endsWith("_stairs")) placedStairs.push([wx, wy, wz]);
        placedCount++;
      }
    }

    if (placedStairs.length > 0) {
      stitchPlacedStairs(host, placedStairs);
    }
  } finally {
    if (targetGroup) host.setElementName(prevElement);
  }

  return { placedCount, stations };
}

// ---------------- Curve-Local Feature Decorator ----------------

export type CurveDecoratorContext = {
  readonly index: number;
  readonly t: number;
  readonly arcLength: number;
  readonly pos: Vec3;
  readonly tangent: Vec3;
  readonly normal: Vec3;
  readonly binormal: Vec3;
  placeLocal(
    forward: number,
    upNormal: number,
    rightBinormal: number,
    blockId: string,
    state?: BlockState,
  ): void;
};

export type DecorateSplineOptions = {
  readonly points?: readonly Vec3Input[];
  readonly controlPoints?: readonly Vec3Input[];
  readonly path?: readonly Vec3Input[];
  /** Spacing in arc-length blocks between stations (default 3.0). Ignored if `count` is provided. */
  readonly spacing?: number;
  readonly count?: number;
  readonly tStart?: number;
  readonly tEnd?: number;
  readonly closed?: boolean;
  readonly upHint?: Vec3Input;
  readonly twist?: (t: number) => number;
  readonly element?: string;
  readonly group?: string;
  readonly callback?: (ctx: CurveDecoratorContext) => void;
  readonly fn?: (ctx: CurveDecoratorContext) => void;
};

function vectorToHorizontalFacing(vx: number, vz: number): BlockFacing {
  if (Math.abs(vx) >= Math.abs(vz)) {
    return vx >= 0 ? "east" : "west";
  }
  return vz >= 0 ? "south" : "north";
}

export function decorateSplineRMF(
  host: VoxelKernelHost,
  optionsOrPoints: DecorateSplineOptions | readonly Vec3Input[],
  maybeCallbackOrSpacing?: ((ctx: CurveDecoratorContext) => void) | number,
  maybeCallback?: (ctx: CurveDecoratorContext) => void,
): void {
  let options: DecorateSplineOptions;
  if (isReadonlyVec3Array(optionsOrPoints)) {
    if (typeof maybeCallbackOrSpacing === "function") {
      options = { points: optionsOrPoints, callback: maybeCallbackOrSpacing };
    } else {
      options = {
        points: optionsOrPoints,
        spacing: typeof maybeCallbackOrSpacing === "number" ? maybeCallbackOrSpacing : 3.0,
        callback: maybeCallback,
      };
    }
  } else {
    options = optionsOrPoints;
  }

  const pts = options.points ?? options.controlPoints ?? options.path;
  const cb = options.callback ?? options.fn;
  if (!pts || !Array.isArray(pts)) {
    throw new Error("curves.decorateSpline() requires `points: [[x,y,z], ...]`.");
  }
  if (typeof cb !== "function") {
    throw new Error("curves.decorateSpline() requires a `callback(ctx)` function.");
  }

  const stations = computeSplineRMF(pts, {
    stepSize: 0.25,
    closed: options.closed,
    upHint: options.upHint,
    twist: options.twist,
  });
  if (stations.length === 0) return;

  const totalLen = stations[stations.length - 1]!.arcLength;
  const tStart = clamp(options.tStart ?? 0, 0, 1);
  const tEnd = clamp(options.tEnd ?? 1, tStart, 1);
  const spanLen = (tEnd - tStart) * totalLen;

  const count =
    options.count !== undefined
      ? clamp(Math.floor(options.count), 1, 2048)
      : Math.max(1, Math.floor(spanLen / Math.max(0.5, Number(options.spacing ?? 3.0))) + 1);

  const prevElement = host.getCurrentElement();
  const targetGroup = options.element ?? options.group;
  if (targetGroup) host.setElementName(targetGroup);

  const offset = host.getOffset();

  const findStationAtT = (targetT: number): RMFStation => {
    let lo = 0;
    let hi = stations.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (stations[mid]!.t < targetT) lo = mid + 1;
      else hi = mid;
    }
    return stations[lo]!;
  };

  try {
    for (let idx = 0; idx < count; idx++) {
      const u = count === 1 ? 0.5 : idx / (count - 1);
      const t = lerp(tStart, tEnd, u);
      const st = findStationAtT(t);

      const placeLocal = (
        forward: number,
        upNormal: number,
        rightBinormal: number,
        blockId: string,
        state?: BlockState,
      ) => {
        const mergedState = extractInlineBlockState(blockId, state);
        const normalizedType = host.validateMaterial(blockId);
        const worldPt = add3(
          st.pos,
          add3(
            scale3(st.tangent, forward),
            add3(scale3(st.normal, upNormal), scale3(st.binormal, rightBinormal)),
          ),
        );

        let mappedState = mergedState;
        if (mergedState?.facing && mergedState.facing !== "up" && mergedState.facing !== "down") {
          const dirVec =
            mergedState.facing === "south"
              ? st.tangent
              : mergedState.facing === "north"
                ? scale3(st.tangent, -1)
                : mergedState.facing === "east"
                  ? st.binormal
                  : scale3(st.binormal, -1);
          mappedState = {
            ...mergedState,
            facing: vectorToHorizontalFacing(dirVec[0], dirVec[2]),
          };
        }

        host.placeWorld(
          Math.round(worldPt[0]) + offset.x,
          Math.round(worldPt[1]) + offset.y,
          Math.round(worldPt[2]) + offset.z,
          normalizedType,
          mappedState,
        );
      };

      cb({
        index: idx,
        t: st.t,
        arcLength: st.arcLength,
        pos: st.pos,
        tangent: st.tangent,
        normal: st.normal,
        binormal: st.binormal,
        placeLocal,
      });
    }
  } finally {
    if (targetGroup) host.setElementName(prevElement);
  }
}
