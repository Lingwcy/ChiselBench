import { VoxelPrimitives } from "./primitives.ts";
import {
  extractInlineBlockState,
  formatArgsPreview,
  isBlockStateObject,
  toPoint3,
  type Axis3,
  type Plane3,
  type Point3,
  type PointInput,
} from "./core.ts";

/**
 * VoxelShapes: High-level 3D geometry & architectural shape primitives.
 * Every method accepts centers/points in `(x, y, z)`, `[x, y, z]`, or `{ x, y, z }` form.
 */
export class VoxelShapes extends VoxelPrimitives {
  public drawSphere(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(
        `drawSphere() requires center coordinates (cx, cy, cz) or [cx, cy, cz] — received ${formatArgsPreview(args)}.`,
      );
    }
    const radius = Number(args[c.nextIndex]);
    const type = args[c.nextIndex + 1];
    const hollow = Boolean(args[c.nextIndex + 2]);
    if (!Number.isFinite(radius) || radius < 0) {
      throw new Error("drawSphere() radius must be >= 0.");
    }
    if (radius > 256) throw new Error("drawSphere() radius too large (max 256).");
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawSphere() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const bound = Math.ceil(radius);
    const r2 = radius * radius;
    const innerR2 = Math.max(0, radius - 1) * Math.max(0, radius - 1);
    for (let x = -bound; x <= bound; x++) {
      for (let y = -bound; y <= bound; y++) {
        for (let z = -bound; z <= bound; z++) {
          const d2 = x * x + y * y + z * z;
          if (d2 <= r2 && (!hollow || d2 > innerR2)) {
            this.placeWorldBlock(
              c.x + x + this.offset.x,
              c.y + y + this.offset.y,
              c.z + z + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  public drawBox(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    const rawType = p2 ? args[p2.nextIndex] : undefined;
    if (!p1 || !p2 || typeof rawType !== "string" || rawType.trim().length === 0) {
      throw new Error(
        `drawBox() requires two 3D points and a block material ID — received ${formatArgsPreview(args)}.`,
      );
    }

    const argAfterType = args[p2.nextIndex + 1];
    const hollow = typeof argAfterType === "boolean" ? argAfterType : false;
    const maybeState =
      typeof argAfterType === "boolean" ? args[p2.nextIndex + 2] : argAfterType;
    const explicitState = isBlockStateObject(maybeState) ? maybeState : undefined;
    const state = extractInlineBlockState(rawType, explicitState);

    if (!hollow) {
      this.fill(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, rawType, state);
      return;
    }

    const normalizedType = this.validateMaterial(rawType);
    const minX = Math.floor(Math.min(p1.x, p2.x));
    const maxX = Math.floor(Math.max(p1.x, p2.x));
    const minY = Math.floor(Math.min(p1.y, p2.y));
    const maxY = Math.floor(Math.max(p1.y, p2.y));
    const minZ = Math.floor(Math.min(p1.z, p2.z));
    const maxZ = Math.floor(Math.max(p1.z, p2.z));

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          if (
            x === minX ||
            x === maxX ||
            y === minY ||
            y === maxY ||
            z === minZ ||
            z === maxZ
          ) {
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

  public drawEllipsoid(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    const rPt = c ? this.parsePoint(args, c.nextIndex) : null;
    if (!c || !rPt) {
      throw new Error(
        `drawEllipsoid() requires center and radii (rx, ry, rz) — received ${formatArgsPreview(args)}.`,
      );
    }
    const type = args[rPt.nextIndex];
    const hollow = Boolean(args[rPt.nextIndex + 1]);
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawEllipsoid() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const sx = Math.max(rPt.x, 0.1);
    const sy = Math.max(rPt.y, 0.1);
    const sz = Math.max(rPt.z, 0.1);
    const ix = Math.max(rPt.x - 1, 0.1);
    const iy = Math.max(rPt.y - 1, 0.1);
    const iz = Math.max(rPt.z - 1, 0.1);
    const bx = Math.ceil(rPt.x);
    const by = Math.ceil(rPt.y);
    const bz = Math.ceil(rPt.z);

    for (let x = -bx; x <= bx; x++) {
      for (let y = -by; y <= by; y++) {
        for (let z = -bz; z <= bz; z++) {
          const outer = (x * x) / (sx * sx) + (y * y) / (sy * sy) + (z * z) / (sz * sz);
          const inner = (x * x) / (ix * ix) + (y * y) / (iy * iy) + (z * z) / (iz * iz);
          if (outer <= 1 && (!hollow || inner > 1)) {
            this.placeWorldBlock(
              c.x + x + this.offset.x,
              c.y + y + this.offset.y,
              c.z + z + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  public drawCylinder(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(
        `drawCylinder() requires center coordinates — received ${formatArgsPreview(args)}.`,
      );
    }
    const radius = Number(args[c.nextIndex]);
    const height = Number(args[c.nextIndex + 1]);
    const type = args[c.nextIndex + 2];
    const axisArg = args[c.nextIndex + 3];
    const axis: Axis3 =
      axisArg === "x" || axisArg === "y" || axisArg === "z" ? axisArg : "y";
    const hollow =
      typeof axisArg === "boolean" ? axisArg : Boolean(args[c.nextIndex + 4]);

    if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(height) || height <= 0) {
      throw new Error("drawCylinder() requires non-negative radius and positive height.");
    }
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawCylinder() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const bound = Math.ceil(radius);
    const r2 = radius * radius;
    const innerR2 = Math.max(0, radius - 1) * Math.max(0, radius - 1);
    const totalHeight = Math.max(1, Math.floor(height));
    const half = Math.floor(totalHeight / 2);

    for (let i = 0; i < totalHeight; i++) {
      const axisOffset = i - half;
      for (let a = -bound; a <= bound; a++) {
        for (let b = -bound; b <= bound; b++) {
          const d2 = a * a + b * b;
          if (d2 <= r2 && (!hollow || d2 > innerR2)) {
            if (axis === "x") {
              this.placeWorldBlock(
                c.x + axisOffset + this.offset.x,
                c.y + a + this.offset.y,
                c.z + b + this.offset.z,
                normalizedType,
                state,
              );
            } else if (axis === "z") {
              this.placeWorldBlock(
                c.x + a + this.offset.x,
                c.y + b + this.offset.y,
                c.z + axisOffset + this.offset.z,
                normalizedType,
                state,
              );
            } else {
              this.placeWorldBlock(
                c.x + a + this.offset.x,
                c.y + axisOffset + this.offset.y,
                c.z + b + this.offset.z,
                normalizedType,
                state,
              );
            }
          }
        }
      }
    }
  }

  public drawCone(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(`drawCone() requires center coordinates — received ${formatArgsPreview(args)}.`);
    }
    const radius = Number(args[c.nextIndex]);
    const height = Number(args[c.nextIndex + 1]);
    const type = args[c.nextIndex + 2];
    const axisArg = args[c.nextIndex + 3];
    const axis: Axis3 =
      axisArg === "x" || axisArg === "y" || axisArg === "z" ? axisArg : "y";

    if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(height) || height <= 0) {
      throw new Error("drawCone() requires non-negative radius and positive height.");
    }
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawCone() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const totalHeight = Math.max(1, Math.floor(height));
    const half = Math.floor(totalHeight / 2);
    for (let i = 0; i < totalHeight; i++) {
      const layerRadius = Math.max(0, radius * (1 - i / totalHeight));
      const axisOffset = i - half;
      if (axis === "x") this.drawCylinder(c.x + axisOffset, c.y, c.z, layerRadius, 1, type, "x");
      else if (axis === "z") this.drawCylinder(c.x, c.y, c.z + axisOffset, layerRadius, 1, type, "z");
      else this.drawCylinder(c.x, c.y + axisOffset, c.z, layerRadius, 1, type, "y");
    }
  }

  public drawCircle(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(`drawCircle() requires center coordinates — received ${formatArgsPreview(args)}.`);
    }
    const radius = Number(args[c.nextIndex]);
    const type = args[c.nextIndex + 1];
    const planeArg = args[c.nextIndex + 2];
    const plane: Plane3 =
      planeArg === "xy" || planeArg === "xz" || planeArg === "yz" ? planeArg : "xz";
    const filled =
      typeof planeArg === "boolean" ? planeArg : Boolean(args[c.nextIndex + 3]);

    if (!Number.isFinite(radius) || radius < 0) throw new Error("drawCircle() radius must be >= 0.");
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawCircle() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const bound = Math.ceil(radius);
    const r2 = radius * radius;
    const innerR2 = Math.max(0, radius - 1) * Math.max(0, radius - 1);

    for (let a = -bound; a <= bound; a++) {
      for (let b = -bound; b <= bound; b++) {
        const d2 = a * a + b * b;
        if (d2 <= r2 && (filled || d2 > innerR2)) {
          if (plane === "xy") {
            this.placeWorldBlock(
              c.x + a + this.offset.x,
              c.y + b + this.offset.y,
              c.z + this.offset.z,
              normalizedType,
              state,
            );
          } else if (plane === "yz") {
            this.placeWorldBlock(
              c.x + this.offset.x,
              c.y + a + this.offset.y,
              c.z + b + this.offset.z,
              normalizedType,
              state,
            );
          } else {
            this.placeWorldBlock(
              c.x + a + this.offset.x,
              c.y + this.offset.y,
              c.z + b + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  public drawArch(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(`drawArch() requires center coordinates — received ${formatArgsPreview(args)}.`);
    }
    const radius = Number(args[c.nextIndex]);
    const type = args[c.nextIndex + 1];
    const planeArg = args[c.nextIndex + 2];
    const plane: Plane3 =
      planeArg === "xy" || planeArg === "xz" || planeArg === "yz" ? planeArg : "xy";
    const thicknessRaw =
      typeof planeArg === "number" ? planeArg : args[c.nextIndex + 3];
    const thickness = typeof thicknessRaw === "number" ? thicknessRaw : 1;

    if (!Number.isFinite(radius) || radius < 0) throw new Error("drawArch() radius must be >= 0.");
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawArch() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const samples = Math.max(12, Math.ceil(radius * 4));
    const depth = Math.max(1, Math.floor(thickness));
    for (let i = 0; i <= samples; i++) {
      const t = Math.PI * (i / samples);
      const a = Math.round(Math.cos(t) * radius);
      const b = Math.round(Math.sin(t) * radius);
      for (let k = 0; k < depth; k++) {
        if (plane === "xy") {
          this.placeWorldBlock(
            c.x + a + this.offset.x,
            c.y + b + this.offset.y,
            c.z + k + this.offset.z,
            normalizedType,
            state,
          );
        } else if (plane === "yz") {
          this.placeWorldBlock(
            c.x + k + this.offset.x,
            c.y + b + this.offset.y,
            c.z + a + this.offset.z,
            normalizedType,
            state,
          );
        } else {
          this.placeWorldBlock(
            c.x + a + this.offset.x,
            c.y + k + this.offset.y,
            c.z + b + this.offset.z,
            normalizedType,
            state,
          );
        }
      }
    }
  }

  /**
   * Rasterize a 3D triangle (`[x,y,z]` or `{x,y,z}` vertices) with plane-distance checking.
   */
  public drawTriangle(p1Input: PointInput, p2Input: PointInput, p3Input: PointInput, type: string): void {
    const p1 = toPoint3(p1Input, "drawTriangle() p1");
    const p2 = toPoint3(p2Input, "drawTriangle() p2");
    const p3 = toPoint3(p3Input, "drawTriangle() p3");
    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const e1 = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z };
    const e2 = { x: p3.x - p1.x, y: p3.y - p1.y, z: p3.z - p1.z };
    const nx = e1.y * e2.z - e1.z * e2.y;
    const ny = e1.z * e2.x - e1.x * e2.z;
    const nz = e1.x * e2.y - e1.y * e2.x;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);

    if (area2 < 1e-6) {
      this.drawLine(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, type);
      this.drawLine(p2.x, p2.y, p2.z, p3.x, p3.y, p3.z, type);
      return;
    }

    const invArea = 1 / area2;
    const unitNormal = { x: nx * invArea, y: ny * invArea, z: nz * invArea };
    const d00 = e2.x * e2.x + e2.y * e2.y + e2.z * e2.z;
    const d01 = e2.x * e1.x + e2.y * e1.y + e2.z * e1.z;
    const d11 = e1.x * e1.x + e1.y * e1.y + e1.z * e1.z;
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-8) return;
    const invDenom = 1 / denom;

    const minX = Math.floor(Math.min(p1.x, p2.x, p3.x));
    const maxX = Math.ceil(Math.max(p1.x, p2.x, p3.x));
    const minY = Math.floor(Math.min(p1.y, p2.y, p3.y));
    const maxY = Math.ceil(Math.max(p1.y, p2.y, p3.y));
    const minZ = Math.floor(Math.min(p1.z, p2.z, p3.z));
    const maxZ = Math.ceil(Math.max(p1.z, p2.z, p3.z));

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          const vx = x - p1.x;
          const vy = y - p1.y;
          const vz = z - p1.z;
          const planeDist = Math.abs(vx * unitNormal.x + vy * unitNormal.y + vz * unitNormal.z);
          if (planeDist > 0.6) continue;

          const d02 = e2.x * vx + e2.y * vy + e2.z * vz;
          const d12 = e1.x * vx + e1.y * vy + e1.z * vz;
          const u = (d11 * d02 - d01 * d12) * invDenom;
          const v = (d00 * d12 - d01 * d02) * invDenom;
          if (u >= -0.05 && v >= -0.05 && u + v <= 1.05) {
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

  /**
   * Draw a 3D quadrilateral (`[x,y,z]` or `{x,y,z}` vertices).
   */
  public drawQuad(
    p1: PointInput,
    p2: PointInput,
    p3: PointInput,
    p4: PointInput,
    type: string,
  ): void {
    this.drawTriangle(p1, p2, p3, type);
    this.drawTriangle(p1, p3, p4, type);
  }

  public drawRegularPolygon(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(
        `drawRegularPolygon() requires center coordinates — received ${formatArgsPreview(args)}.`,
      );
    }
    const radius = Number(args[c.nextIndex]);
    const sides = Number(args[c.nextIndex + 1]);
    const type = args[c.nextIndex + 2];
    const planeArg = args[c.nextIndex + 3];
    const plane: Plane3 =
      planeArg === "xy" || planeArg === "xz" || planeArg === "yz" ? planeArg : "xz";
    const filled =
      typeof planeArg === "boolean" ? planeArg : Boolean(args[c.nextIndex + 4]);

    const n = Math.max(3, Math.floor(sides));
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new Error("drawRegularPolygon() requires positive radius.");
    }
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(
        `drawRegularPolygon() requires a block material ID — received ${formatArgsPreview(args)}.`,
      );
    }

    const vertices: Point3[] = [];
    for (let i = 0; i < n; i++) {
      const angle = (2 * Math.PI * i) / n;
      const a = Math.round(Math.cos(angle) * radius);
      const b = Math.round(Math.sin(angle) * radius);
      if (plane === "xy") vertices.push({ x: c.x + a, y: c.y + b, z: c.z });
      else if (plane === "yz") vertices.push({ x: c.x, y: c.y + a, z: c.z + b });
      else vertices.push({ x: c.x + a, y: c.y, z: c.z + b });
    }
    const center: Point3 = { x: c.x, y: c.y, z: c.z };
    for (let i = 0; i < n; i++) {
      const a = vertices[i]!;
      const b = vertices[(i + 1) % n]!;
      if (filled) {
        this.drawTriangle(center, a, b, type);
      } else {
        this.drawLine(a.x, a.y, a.z, b.x, b.y, b.z, type);
      }
    }
  }

  public drawDome(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(`drawDome() requires center coordinates — received ${formatArgsPreview(args)}.`);
    }
    const radius = Number(args[c.nextIndex]);
    const type = args[c.nextIndex + 1];
    const hollow = Boolean(args[c.nextIndex + 2]);
    if (!Number.isFinite(radius) || radius < 0) throw new Error("drawDome() radius must be >= 0.");
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawDome() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const bound = Math.ceil(radius);
    const r2 = radius * radius;
    const innerR2 = Math.max(0, radius - 1) * Math.max(0, radius - 1);

    for (let x = -bound; x <= bound; x++) {
      for (let y = 0; y <= bound; y++) {
        for (let z = -bound; z <= bound; z++) {
          const d2 = x * x + y * y + z * z;
          if (d2 <= r2 && (!hollow || d2 > innerR2)) {
            this.placeWorldBlock(
              c.x + x + this.offset.x,
              c.y + y + this.offset.y,
              c.z + z + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }

  public drawTorus(...args: unknown[]): void {
    const c = this.parsePoint(args, 0);
    if (!c) {
      throw new Error(`drawTorus() requires center coordinates — received ${formatArgsPreview(args)}.`);
    }
    const majorR = Number(args[c.nextIndex]);
    const minorR = Number(args[c.nextIndex + 1]);
    const type = args[c.nextIndex + 2];
    const axisArg = args[c.nextIndex + 3];
    const axis: Axis3 =
      axisArg === "x" || axisArg === "y" || axisArg === "z" ? axisArg : "y";

    if (!Number.isFinite(majorR) || !Number.isFinite(minorR) || majorR < 0 || minorR < 0) {
      throw new Error("drawTorus() radii must be >= 0.");
    }
    if (typeof type !== "string" || !type.trim()) {
      throw new Error(`drawTorus() requires a block material ID — received ${formatArgsPreview(args)}.`);
    }

    const state = extractInlineBlockState(type);
    const normalizedType = this.validateMaterial(type);
    const bound = Math.ceil(majorR + minorR);
    const minorR2 = minorR * minorR;

    for (let x = -bound; x <= bound; x++) {
      for (let y = -bound; y <= bound; y++) {
        for (let z = -bound; z <= bound; z++) {
          let u = x;
          let v = y;
          let w = z;
          if (axis === "x") {
            u = y;
            v = x;
            w = z;
          } else if (axis === "z") {
            u = x;
            v = z;
            w = y;
          }
          const dist = Math.sqrt(u * u + w * w);
          if ((dist - majorR) * (dist - majorR) + v * v <= minorR2) {
            this.placeWorldBlock(
              c.x + x + this.offset.x,
              c.y + y + this.offset.y,
              c.z + z + this.offset.z,
              normalizedType,
              state,
            );
          }
        }
      }
    }
  }
}
