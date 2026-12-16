import type { BlockState } from "../../shared/voxel.ts";
import {
  VoxelCore,
  extractInlineBlockState,
  formatArgsPreview,
  isBlockStateObject,
  toPoint3,
  type PointInput,
} from "./core.ts";
import { parseBoundsInput, type BoundsInput } from "./math3d.ts";

function isBoundsSingleArg(arg: unknown): arg is BoundsInput {
  if (Array.isArray(arg)) {
    return arg.length === 2 || arg.length === 6;
  }
  if (typeof arg === "object" && arg !== null) {
    const rec = arg as Record<string, unknown>;
    return (
      ("min" in rec && "max" in rec) ||
      ("p1" in rec && "p2" in rec) ||
      ("from" in rec && "to" in rec) ||
      ("x1" in rec && "x2" in rec) ||
      ("minX" in rec && "maxX" in rec)
    );
  }
  return false;
}

/**
 * VoxelPrimitives: Essential drawing commands.
 * Implements fill, eraseFill, 3D Bresenham lines, polylines, and cubic Bezier curves.
 */
export class VoxelPrimitives extends VoxelCore {
  /**
   * Fill a rectangular volume.
   * Supports:
   * - `fill(x1, y1, z1, x2, y2, z2, type, state?)`
   * - `fill([x1, y1, z1], [x2, y2, z2], type, state?)`
   * - `fill({x, y, z}, {x, y, z}, type, state?)`
   * - `fill(boundsBox, type, state?)`
   */
  public fill(...args: unknown[]): void {
    let x1: number;
    let y1: number;
    let z1: number;
    let x2: number;
    let y2: number;
    let z2: number;
    let typeIdx: number;

    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;

    if (p1 && p2) {
      x1 = p1.x;
      y1 = p1.y;
      z1 = p1.z;
      x2 = p2.x;
      y2 = p2.y;
      z2 = p2.z;
      typeIdx = p2.nextIndex;
    } else if (args.length >= 2 && isBoundsSingleArg(args[0])) {
      const box = parseBoundsInput(args[0], "fill() bounds");
      [x1, y1, z1] = box.min;
      [x2, y2, z2] = box.max;
      typeIdx = 1;
    } else {
      throw new Error(
        `fill() requires two 3D points and a block material ID (e.g. fill(x1, y1, z1, x2, y2, z2, blockId) or fill([x1,y1,z1], [x2,y2,z2], blockId)) — received ${args.length} args: ${formatArgsPreview(args)}.`,
      );
    }

    const rawType = args[typeIdx];
    if (typeof rawType !== "string" || rawType.trim().length === 0) {
      throw new Error(
        `fill() requires a non-empty block material ID after the two points — received ${args.length} args: ${formatArgsPreview(args)}.`,
      );
    }

    const rawState = args[typeIdx + 1];
    const explicitState: BlockState | undefined = isBlockStateObject(rawState)
      ? rawState
      : undefined;
    const state = extractInlineBlockState(rawType, explicitState);
    const normalizedType = this.validateMaterial(rawType);

    const minX = Math.floor(Math.min(x1, x2));
    const maxX = Math.floor(Math.max(x1, x2));
    const minY = Math.floor(Math.min(y1, y2));
    const maxY = Math.floor(Math.max(y1, y2));
    const minZ = Math.floor(Math.min(z1, z2));
    const maxZ = Math.floor(Math.max(z1, z2));

    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxY) ||
      !Number.isFinite(minZ) ||
      !Number.isFinite(maxZ)
    ) {
      throw new Error("fill() coordinates must be finite numbers.");
    }

    const count = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
    if (count > this.config.maxFillVolume) {
      throw new Error(
        `Fill volume (${count} voxels) exceeds limit (${this.config.maxFillVolume}). Break it into smaller regions.`,
      );
    }

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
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

  /**
   * Erase all blocks in a rectangular volume.
   * Supports `eraseFill(x1, y1, z1, x2, y2, z2)`, `eraseFill(p1, p2)`, or `eraseFill(bounds)`.
   */
  public eraseFill(...args: unknown[]): void {
    let x1: number;
    let y1: number;
    let z1: number;
    let x2: number;
    let y2: number;
    let z2: number;

    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    if (p1 && p2) {
      x1 = p1.x;
      y1 = p1.y;
      z1 = p1.z;
      x2 = p2.x;
      y2 = p2.y;
      z2 = p2.z;
    } else if (args.length >= 1 && isBoundsSingleArg(args[0])) {
      const box = parseBoundsInput(args[0], "eraseFill() bounds");
      [x1, y1, z1] = box.min;
      [x2, y2, z2] = box.max;
    } else {
      throw new Error(
        `eraseFill() requires two 3D points — received ${args.length} args: ${formatArgsPreview(args)}.`,
      );
    }

    const minX = Math.floor(Math.min(x1, x2));
    const maxX = Math.floor(Math.max(x1, x2));
    const minY = Math.floor(Math.min(y1, y2));
    const maxY = Math.floor(Math.max(y1, y2));
    const minZ = Math.floor(Math.min(z1, z2));
    const maxZ = Math.floor(Math.max(z1, z2));

    const count = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
    if (count > this.config.maxFillVolume) {
      throw new Error(
        `eraseFill volume (${count} voxels) exceeds limit (${this.config.maxFillVolume}).`,
      );
    }

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          this.erase(x, y, z);
        }
      }
    }
  }

  /**
   * 3D Bresenham line algorithm supporting `(x1, y1, z1, x2, y2, z2, type, state?)`
   * and `(p1, p2, type, state?)`.
   */
  public drawLine(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const rawType = p2 ? args[p2.nextIndex] : undefined;
    if (!p1 || !p2 || typeof rawType !== "string" || rawType.trim().length === 0) {
      throw new Error(
        `drawLine() requires two 3D points and a block material ID — received ${formatArgsPreview(args)}.`,
      );
    }
    const rawState = args[p2.nextIndex + 1];
    const explicitState = isBlockStateObject(rawState) ? rawState : undefined;
    const state = extractInlineBlockState(rawType, explicitState);
    const normalizedType = this.validateMaterial(rawType);

    let cx = Math.floor(p1.x);
    let cy = Math.floor(p1.y);
    let cz = Math.floor(p1.z);
    const tx = Math.floor(p2.x);
    const ty = Math.floor(p2.y);
    const tz = Math.floor(p2.z);

    const dx = Math.abs(tx - cx);
    const dy = Math.abs(ty - cy);
    const dz = Math.abs(tz - cz);
    const xs = tx > cx ? 1 : -1;
    const ys = ty > cy ? 1 : -1;
    const zs = tz > cz ? 1 : -1;

    this.placeWorldBlock(
      cx + this.offset.x,
      cy + this.offset.y,
      cz + this.offset.z,
      normalizedType,
      state,
    );

    if (dx >= dy && dx >= dz) {
      let err1 = 2 * dy - dx;
      let err2 = 2 * dz - dx;
      while (cx !== tx) {
        cx += xs;
        if (err1 >= 0) {
          cy += ys;
          err1 -= 2 * dx;
        }
        if (err2 >= 0) {
          cz += zs;
          err2 -= 2 * dx;
        }
        err1 += 2 * dy;
        err2 += 2 * dz;
        this.placeWorldBlock(
          cx + this.offset.x,
          cy + this.offset.y,
          cz + this.offset.z,
          normalizedType,
          state,
        );
      }
    } else if (dy >= dx && dy >= dz) {
      let err1 = 2 * dx - dy;
      let err2 = 2 * dz - dy;
      while (cy !== ty) {
        cy += ys;
        if (err1 >= 0) {
          cx += xs;
          err1 -= 2 * dy;
        }
        if (err2 >= 0) {
          cz += zs;
          err2 -= 2 * dy;
        }
        err1 += 2 * dx;
        err2 += 2 * dz;
        this.placeWorldBlock(
          cx + this.offset.x,
          cy + this.offset.y,
          cz + this.offset.z,
          normalizedType,
          state,
        );
      }
    } else {
      let err1 = 2 * dy - dz;
      let err2 = 2 * dx - dz;
      while (cz !== tz) {
        cz += zs;
        if (err1 >= 0) {
          cy += ys;
          err1 -= 2 * dz;
        }
        if (err2 >= 0) {
          cx += xs;
          err2 -= 2 * dz;
        }
        err1 += 2 * dy;
        err2 += 2 * dx;
        this.placeWorldBlock(
          cx + this.offset.x,
          cy + this.offset.y,
          cz + this.offset.z,
          normalizedType,
          state,
        );
      }
    }
  }

  /**
   * Connect multiple 3D points (`[x,y,z]` or `{x,y,z}`) with volumetric line segments.
   */
  public drawCurve(points: readonly PointInput[], type: string, thickness = 1): void {
    if (!Array.isArray(points) || points.length < 2) return;
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    for (let i = 0; i < points.length - 1; i++) {
      const a = toPoint3(points[i]!, "drawCurve() point");
      const b = toPoint3(points[i + 1]!, "drawCurve() point");
      this.drawThickSegment(a.x, a.y, a.z, b.x, b.y, b.z, thickness, normalizedType, state);
    }
  }

  /**
   * Draw a cubic Bezier curve between p0 and p3 guided by control points p1 and p2.
   */
  public drawBezierCurve(
    p0Input: PointInput,
    p1Input: PointInput,
    p2Input: PointInput,
    p3Input: PointInput,
    type: string,
    thickness = 1,
    steps = 20,
  ): void {
    const p0 = toPoint3(p0Input, "drawBezierCurve() p0");
    const p1 = toPoint3(p1Input, "drawBezierCurve() p1");
    const p2 = toPoint3(p2Input, "drawBezierCurve() p2");
    const p3 = toPoint3(p3Input, "drawBezierCurve() p3");
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const totalSteps = Math.max(1, Math.min(500, Math.floor(steps)));
    let lastPt = p0;
    for (let i = 1; i <= totalSteps; i++) {
      const t = i / totalSteps;
      const mt = 1 - t;
      const x =
        mt * mt * mt * p0.x +
        3 * mt * mt * t * p1.x +
        3 * mt * t * t * p2.x +
        t * t * t * p3.x;
      const y =
        mt * mt * mt * p0.y +
        3 * mt * mt * t * p1.y +
        3 * mt * t * t * p2.y +
        t * t * t * p3.y;
      const z =
        mt * mt * mt * p0.z +
        3 * mt * mt * t * p1.z +
        3 * mt * t * t * p2.z +
        t * t * t * p3.z;
      const currentPt = { x, y, z };
      this.drawThickSegment(
        lastPt.x,
        lastPt.y,
        lastPt.z,
        currentPt.x,
        currentPt.y,
        currentPt.z,
        thickness,
        normalizedType,
        state,
      );
      lastPt = currentPt;
    }
  }

  protected stampBrush(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    normalizedType: string,
    state?: BlockState,
  ): void {
    const r = Math.max(0, Math.floor(radius));
    if (r === 0) {
      this.placeWorldBlock(
        cx + this.offset.x,
        cy + this.offset.y,
        cz + this.offset.z,
        normalizedType,
        state,
      );
      return;
    }
    const r2 = r * r;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx * dx + dy * dy + dz * dz <= r2) {
            this.placeWorldBlock(
              cx + dx + this.offset.x,
              cy + dy + this.offset.y,
              cz + dz + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  private drawThickSegment(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    thickness: number,
    normalizedType: string,
    state?: BlockState,
  ): void {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), Math.abs(z2 - z1)));
    const brushRadius = Math.max(0, Math.floor(thickness) - 1);
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const cx = Math.round(x1 + (x2 - x1) * t);
      const cy = Math.round(y1 + (y2 - y1) * t);
      const cz = Math.round(z1 + (z2 - z1) * t);
      this.stampBrush(cx, cy, cz, brushRadius, normalizedType, state);
    }
  }
}
