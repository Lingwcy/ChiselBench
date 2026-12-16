import { VoxelInteriors } from "./interiors.ts";
import {
  extractInlineBlockState,
  formatArgsPreview,
  toPoint3,
  type Axis3,
  type PointInput,
  type RepeatCallback,
} from "./core.ts";

/**
 * VoxelTransformations: Spatial transforms, procedural patterns, arrays, and extrusion.
 * All region coordinates are consistently interpreted in current local (offset-adjusted) space,
 * and every point argument accepts `[x, y, z]`, `{ x, y, z }`, or `(x, y, z)`.
 */
export class VoxelTransformations extends VoxelInteriors {
  /**
   * Replace all blocks matching `fromType` with `toType`, preserving block state and element names.
   */
  public replaceMaterial(fromType: string, toType: string): void {
    const from = this.normalizeMaterial(fromType);
    const to = this.validateMaterial(toType);
    const snapshot = Array.from(this.voxels.entries());
    for (const [key, voxel] of snapshot) {
      if (voxel.type === from) {
        const elementName = this.voxelKeyToElementName.get(key) ?? this.currentElementName;
        this.placeWorldBlock(voxel.x, voxel.y, voxel.z, to, voxel.state, elementName);
      }
    }
  }

  /**
   * Copy all blocks in [p1, p2] (local coords) to destination origin `to` (local coords).
   */
  public copyRegion(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const to = p2 ? this.parsePoint(args, p2.nextIndex) : null;
    if (!p1 || !p2 || !to) {
      throw new Error(
        `copyRegion() requires source bounds (p1, p2) and destination point — received ${formatArgsPreview(args)}.`,
      );
    }

    const minX = Math.floor(Math.min(p1.x, p2.x) + this.offset.x);
    const maxX = Math.floor(Math.max(p1.x, p2.x) + this.offset.x);
    const minY = Math.floor(Math.min(p1.y, p2.y) + this.offset.y);
    const maxY = Math.floor(Math.max(p1.y, p2.y) + this.offset.y);
    const minZ = Math.floor(Math.min(p1.z, p2.z) + this.offset.z);
    const maxZ = Math.floor(Math.max(p1.z, p2.z) + this.offset.z);

    const destX = Math.floor(to.x + this.offset.x);
    const destY = Math.floor(to.y + this.offset.y);
    const destZ = Math.floor(to.z + this.offset.z);

    const src = Array.from(this.voxels.values()).filter(
      (v) =>
        v.x >= minX && v.x <= maxX && v.y >= minY && v.y <= maxY && v.z >= minZ && v.z <= maxZ,
    );
    for (const v of src) {
      this.placeWorldBlock(
        destX + (v.x - minX),
        destY + (v.y - minY),
        destZ + (v.z - minZ),
        v.type,
        v.state,
      );
    }
  }

  /**
   * Mirror all blocks in [p1, p2] (local coords) across `axis = origin` (local coord).
   */
  public mirrorRegion(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const axisArg = p2 ? args[p2.nextIndex] : undefined;
    if (!p1 || !p2 || (axisArg !== "x" && axisArg !== "y" && axisArg !== "z")) {
      throw new Error(
        `mirrorRegion() requires bounds (p1, p2) and axis ("x" | "y" | "z") — received ${formatArgsPreview(args)}.`,
      );
    }
    const axis: Axis3 = axisArg;
    const origin =
      typeof args[p2.nextIndex + 1] === "number" ? (args[p2.nextIndex + 1] as number) : 0;

    const minX = Math.floor(Math.min(p1.x, p2.x) + this.offset.x);
    const maxX = Math.floor(Math.max(p1.x, p2.x) + this.offset.x);
    const minY = Math.floor(Math.min(p1.y, p2.y) + this.offset.y);
    const maxY = Math.floor(Math.max(p1.y, p2.y) + this.offset.y);
    const minZ = Math.floor(Math.min(p1.z, p2.z) + this.offset.z);
    const maxZ = Math.floor(Math.max(p1.z, p2.z) + this.offset.z);

    const worldOrigin =
      axis === "x"
        ? origin + this.offset.x
        : axis === "y"
          ? origin + this.offset.y
          : origin + this.offset.z;

    const src = Array.from(this.voxels.values()).filter(
      (v) =>
        v.x >= minX && v.x <= maxX && v.y >= minY && v.y <= maxY && v.z >= minZ && v.z <= maxZ,
    );
    for (const v of src) {
      const wx = axis === "x" ? Math.round(worldOrigin - (v.x - worldOrigin)) : v.x;
      const wy = axis === "y" ? Math.round(worldOrigin - (v.y - worldOrigin)) : v.y;
      const wz = axis === "z" ? Math.round(worldOrigin - (v.z - worldOrigin)) : v.z;
      this.placeWorldBlock(wx, wy, wz, v.type, v.state);
    }
  }

  /**
   * Rotate all blocks in [p1, p2] (local coords) around `center` (local coords) by `angleDeg`.
   */
  public rotateRegion(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const axisArg = p2 ? args[p2.nextIndex] : undefined;
    const angleDeg = p2 ? Number(args[p2.nextIndex + 1]) : NaN;
    if (
      !p1 ||
      !p2 ||
      (axisArg !== "x" && axisArg !== "y" && axisArg !== "z") ||
      !Number.isFinite(angleDeg)
    ) {
      throw new Error(
        `rotateRegion() requires bounds (p1, p2), axis ("x"|"y"|"z"), and angleDeg — received ${formatArgsPreview(args)}.`,
      );
    }
    const axis: Axis3 = axisArg;
    const centerRaw = args[p2.nextIndex + 2];
    const center =
      centerRaw !== undefined ? toPoint3(centerRaw as PointInput, "rotateRegion() center") : undefined;

    const minX = Math.floor(Math.min(p1.x, p2.x) + this.offset.x);
    const maxX = Math.floor(Math.max(p1.x, p2.x) + this.offset.x);
    const minY = Math.floor(Math.min(p1.y, p2.y) + this.offset.y);
    const maxY = Math.floor(Math.max(p1.y, p2.y) + this.offset.y);
    const minZ = Math.floor(Math.min(p1.z, p2.z) + this.offset.z);
    const maxZ = Math.floor(Math.max(p1.z, p2.z) + this.offset.z);

    const src = Array.from(this.voxels.values()).filter(
      (v) =>
        v.x >= minX && v.x <= maxX && v.y >= minY && v.y <= maxY && v.z >= minZ && v.z <= maxZ,
    );
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const cx = (center?.x ?? 0) + this.offset.x;
    const cy = (center?.y ?? 0) + this.offset.y;
    const cz = (center?.z ?? 0) + this.offset.z;

    for (const v of src) {
      const rx = v.x - cx;
      const ry = v.y - cy;
      const rz = v.z - cz;
      let nx = rx;
      let ny = ry;
      let nz = rz;
      if (axis === "y") {
        nx = rx * cos - rz * sin;
        nz = rx * sin + rz * cos;
      } else if (axis === "x") {
        ny = ry * cos - rz * sin;
        nz = ry * sin + rz * cos;
      } else if (axis === "z") {
        nx = rx * cos - ry * sin;
        ny = rx * sin + ry * cos;
      }
      this.placeWorldBlock(
        Math.round(nx + cx),
        Math.round(ny + cy),
        Math.round(nz + cz),
        v.type,
        v.state,
      );
    }
  }

  public repeatLine(
    startInput: PointInput,
    deltaInput: PointInput,
    count: number,
    callback: RepeatCallback,
  ): void {
    const start = toPoint3(startInput, "repeatLine() start");
    const delta = toPoint3(deltaInput, "repeatLine() delta");
    const total = Math.max(0, Math.floor(count));
    for (let i = 0; i < total; i++) {
      callback(start.x + delta.x * i, start.y + delta.y * i, start.z + delta.z * i, i);
    }
  }

  public repeatGrid(
    originInput: PointInput,
    stepXInput: PointInput,
    stepZInput: PointInput,
    countX: number,
    countZ: number,
    callback: RepeatCallback,
  ): void {
    const origin = toPoint3(originInput, "repeatGrid() origin");
    const stepX = toPoint3(stepXInput, "repeatGrid() stepX");
    const stepZ = toPoint3(stepZInput, "repeatGrid() stepZ");
    const nx = Math.max(0, Math.floor(countX));
    const nz = Math.max(0, Math.floor(countZ));
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        callback(
          origin.x + stepX.x * ix + stepZ.x * iz,
          origin.y + stepX.y * ix + stepZ.y * iz,
          origin.z + stepX.z * ix + stepZ.z * iz,
          ix,
          iz,
        );
      }
    }
  }

  public repeatRotate(
    centerInput: PointInput,
    radius: number,
    count: number,
    callback: (x: number, y: number, z: number, angleDeg: number, index: number) => void,
    axis: Axis3 = "y",
  ): void {
    const center = toPoint3(centerInput, "repeatRotate() center");
    const total = Math.max(1, Math.floor(count));
    for (let i = 0; i < total; i++) {
      const angleDeg = (360 * i) / total;
      const rad = (angleDeg * Math.PI) / 180;
      const a = Math.round(Math.cos(rad) * radius);
      const b = Math.round(Math.sin(rad) * radius);
      if (axis === "x") callback(center.x, center.y + a, center.z + b, angleDeg, i);
      else if (axis === "z") callback(center.x + a, center.y + b, center.z, angleDeg, i);
      else callback(center.x + a, center.y, center.z + b, angleDeg, i);
    }
  }

  public extrude(
    points: readonly PointInput[],
    deltaInput: PointInput,
    steps: number,
    type: string,
  ): void {
    if (!Array.isArray(points) || points.length === 0) return;
    const delta = toPoint3(deltaInput, "extrude() delta");
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const totalSteps = Math.max(1, Math.floor(steps));
    const parsedPoints = points.map((p) => toPoint3(p, "extrude() point"));
    for (let s = 0; s < totalSteps; s++) {
      for (const pt of parsedPoints) {
        this.placeWorldBlock(
          pt.x + delta.x * s + this.offset.x,
          pt.y + delta.y * s + this.offset.y,
          pt.z + delta.z * s + this.offset.z,
          normalizedType,
          state,
        );
      }
    }
  }

  public drawPattern(...args: unknown[]): void {
    const pt1 = this.parsePoint(args, 0);
    const pt2 = pt1 ? this.parsePoint(args, pt1.nextIndex) : null;
    const type = pt2 ? args[pt2.nextIndex] : undefined;
    const condition = pt2 ? args[pt2.nextIndex + 1] : undefined;
    if (
      !pt1 ||
      !pt2 ||
      typeof type !== "string" ||
      typeof condition !== "function"
    ) {
      throw new Error(
        `drawPattern() requires two 3D points, a block ID, and a predicate function — received ${formatArgsPreview(args)}.`,
      );
    }
    const pred = condition as (x: number, y: number, z: number) => boolean;
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const minX = Math.floor(Math.min(pt1.x, pt2.x));
    const maxX = Math.floor(Math.max(pt1.x, pt2.x));
    const minY = Math.floor(Math.min(pt1.y, pt2.y));
    const maxY = Math.floor(Math.max(pt1.y, pt2.y));
    const minZ = Math.floor(Math.min(pt1.z, pt2.z));
    const maxZ = Math.floor(Math.max(pt1.z, pt2.z));

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          if (pred(x, y, z)) {
            this.placeWorldBlock(
              x + this.offset.x,
              y + this.offset.y,
              z + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  public scatter(
    points: readonly PointInput[],
    type: string,
    count: number,
    seed = 42,
  ): void {
    if (!Array.isArray(points) || points.length === 0) return;
    const blockState = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const total = Math.max(0, Math.floor(count));
    const parsedPoints = points.map((p) => toPoint3(p, "scatter() point"));
    let rng = (seed >>> 0) || 1;
    const nextRand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 0x100000000;
    };
    for (let i = 0; i < total; i++) {
      const p = parsedPoints[Math.floor(nextRand() * parsedPoints.length)]!;
      this.placeWorldBlock(
        p.x + this.offset.x,
        p.y + this.offset.y,
        p.z + this.offset.z,
        normalizedType,
        blockState,
      );
    }
  }

  public applyPattern(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const rawType = p2 ? args[p2.nextIndex] : undefined;
    if (!p1 || !p2 || typeof rawType !== "string" || rawType.trim().length === 0) return;

    const spacing =
      typeof args[p2.nextIndex + 1] === "number"
        ? Math.max(1, Math.floor(args[p2.nextIndex + 1] as number))
        : 3;
    const width =
      typeof args[p2.nextIndex + 2] === "number"
        ? Math.max(1, Math.floor(args[p2.nextIndex + 2] as number))
        : 1;

    const state = extractInlineBlockState(rawType);
    const normalizedType = this.validateMaterial(rawType);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dz = p2.z - p1.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len === 0) {
      this.placeWorldBlock(
        p1.x + this.offset.x,
        p1.y + this.offset.y,
        p1.z + this.offset.z,
        normalizedType,
        state,
      );
      return;
    }
    const steps = Math.ceil(len);
    for (let s = 0; s <= steps; s++) {
      if (s % spacing < width) {
        const t = s / steps;
        this.placeWorldBlock(
          Math.round(p1.x + dx * t) + this.offset.x,
          Math.round(p1.y + dy * t) + this.offset.y,
          Math.round(p1.z + dz * t) + this.offset.z,
          normalizedType,
          state,
        );
      }
    }
  }

  public getNormal(x1: number, z1: number, x2: number, z2: number): { nx: number; nz: number } {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.sqrt(dx * dx + dz * dz);
    if (len === 0) return { nx: 0, nz: 0 };
    return { nx: -dz / len, nz: dx / len };
  }
}
