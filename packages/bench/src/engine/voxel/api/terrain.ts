import type { BlockState } from "../../shared/voxel.ts";
import { pointInPolygon2D, polygonInwardDistance2D, type Point2D, type Point2Input } from "./arch.ts";
import {
  clamp,
  coherentNoise3D,
  fbm3D,
  lerp,
  parseBoundsInput,
  resolveSubBlockFamily,
  smoothstep,
  toVec3,
  type BoundsInput,
  type Vec3Input,
} from "./math3d.ts";
import type { VoxelKernelHost } from "./shading.ts";

export type TerrainPreset =
  | "rolling_hills"
  | "alpine"
  | "river_valley"
  | "coastal_cliffs"
  | "karst_peaks"
  | "mesa";

export type TerrainGenerateOptions = {
  /** 2D horizontal bounds `[[x1, baseY, z1], [x2, maxY, z2]]` or `{ min, max }` (default `[-32, 0, -32]` to `[32, 32, 32]`). */
  readonly bounds?: BoundsInput;
  readonly preset?: TerrainPreset;
  readonly seed?: number;
  /** Baseline elevation Y (default 0). */
  readonly baseY?: number;
  /** Vertical relief amplitude in blocks (default 18). */
  readonly amplitude?: number;
  /** Fundamental spatial frequency (default 0.022). */
  readonly frequency?: number;
  readonly octaves?: number;
  /** Blend between smooth fBm (0) and sharp Ridged Multifractal peaks (1). */
  readonly ridgeWeight?: number;
  /** Domain warp displacement in blocks (default 10). */
  readonly warpStrength?: number;
  /** Number of hydraulic erosion droplets simulated on the heightfield (default 900). */
  readonly erosionIterations?: number;
  /** Optional water table Y level; depressions below `waterLevel` fill with `minecraft:water`. */
  readonly waterLevel?: number;
  /** Optional snow line Y level above which gentle/moderate slopes receive snow caps. */
  readonly snowLine?: number;
  /** Depth of solid bedrock/stone crust voxelized below surface (default 4; keeps voxel count lean). */
  readonly crustDepth?: number;
  /** Fit half-slabs on gentle meadow slopes for smoother contours (default false so buildings/flora sit flush). */
  readonly fitSlabs?: boolean;
  readonly topMaterial?: string;
  readonly soilMaterial?: string;
  readonly cliffMaterial?: string;
  readonly element?: string;
};

export type GradeSupportStyle = "auto" | "retaining_wall" | "stilts" | "embankment";

export type GradeFootprintOptions = {
  /** 2D building footprint polygon `[[x, z], ...]`. */
  readonly footprint?: ReadonlyArray<Point2Input>;
  /** Rectangular shorthand `[[x1, y, z1], [x2, y, z2]]` when `footprint` is omitted. */
  readonly bounds?: BoundsInput;
  /** Target platform top Y coordinate (if omitted, automatically chooses median terrain height inside footprint). */
  readonly targetY?: number;
  /** Smooth Hermite blending margin in blocks outside footprint (default 6). */
  readonly blendRadius?: number;
  /** Structural support strategy when elevation drop exceeds `wallThreshold` (default `"auto"`). */
  readonly supportStyle?: GradeSupportStyle;
  /** Height delta in blocks that triggers a masonry retaining wall or timber stilts (default 2.5). */
  readonly wallThreshold?: number;
  readonly padMaterial?: string;
  readonly wallMaterial?: string;
  readonly stiltMaterial?: string;
  readonly clearAbove?: number;
  readonly element?: string;
};

function toPoint2(p: Point2Input): [number, number] {
  if (Array.isArray(p)) {
    if (p.length === 2) return [Number(p[0]), Number(p[1])];
    if (p.length >= 3) return [Number(p[0]), Number(p[2])];
  }
  if (typeof p === "object" && p !== null) {
    const rec = p as Record<string, unknown>;
    if (typeof rec.x === "number" && typeof rec.z === "number") {
      return [rec.x, rec.z];
    }
  }
  throw new Error(`Invalid 2D terrain footprint point: ${JSON.stringify(p)}`);
}

function ridgedMultifractal2D(
  x: number,
  z: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let freq = 1.0;
  let amp = 0.5;
  let weight = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let signal = 1.0 - Math.abs(coherentNoise3D(x * freq, 0.37, z * freq, seed + i * 131));
    signal *= signal;
    signal *= weight;
    weight = clamp(signal * 2.0, 0, 1);
    sum += signal * amp;
    norm += amp;
    freq *= 2.05;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0;
}

function makePrng(seed: number): () => number {
  let s = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stateful 2D eroded heightfield attached to each VoxelAPI instance so
 * architecture, grading, flora scatter, and geodesic pathfinding share exact ground data.
 */
export class TerrainController {
  private readonly host: VoxelKernelHost;
  private grid: Float32Array | null = null;
  private minX = 0;
  private minZ = 0;
  private width = 0;
  private depth = 0;
  private waterLevel: number | null = null;

  constructor(host: VoxelKernelHost) {
    this.host = host;
  }

  public getWaterLevel(): number | null {
    return this.waterLevel;
  }

  /**
   * Query exact terrain surface Y at local coordinates `(lx, lz)`.
   * Falls back to scanning highest non-foliage ground voxel if no heightfield was generated.
   */
  public heightAt(lx: number, lz: number): number {
    if (this.grid && this.width > 0 && this.depth > 0) {
      const gx = clamp(lx - this.minX, 0, this.width - 1.001);
      const gz = clamp(lz - this.minZ, 0, this.depth - 1.001);
      const ix = Math.floor(gx);
      const iz = Math.floor(gz);
      const fx = gx - ix;
      const fz = gz - iz;
      const ix1 = Math.min(this.width - 1, ix + 1);
      const iz1 = Math.min(this.depth - 1, iz + 1);
      const h00 = this.grid[iz * this.width + ix]!;
      const h10 = this.grid[iz * this.width + ix1]!;
      const h01 = this.grid[iz1 * this.width + ix]!;
      const h11 = this.grid[iz1 * this.width + ix1]!;
      return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
    }

    // Fallback: scan live voxels at (wx, *, wz)
    const off = this.host.getOffset();
    const wx = Math.floor(lx) + off.x;
    const wz = Math.floor(lz) + off.z;
    let bestY: number | null = null;
    for (const v of this.host.getAllWorldVoxels()) {
      if (v.x === wx && v.z === wz) {
        if (
          v.type.includes("leaves") ||
          v.type.includes("log") ||
          v.type.includes("vine") ||
          v.type === "minecraft:water"
        ) {
          continue;
        }
        const ly = v.y - off.y;
        if (bestY === null || ly > bestY) bestY = ly;
      }
    }
    return bestY ?? 0;
  }

  public slopeAt(lx: number, lz: number): number {
    const hL = this.heightAt(lx - 1, lz);
    const hR = this.heightAt(lx + 1, lz);
    const hD = this.heightAt(lx, lz - 1);
    const hU = this.heightAt(lx, lz + 1);
    return Math.hypot((hR - hL) * 0.5, (hU - hD) * 0.5);
  }

  public generate(options: TerrainGenerateOptions = {}): {
    placedCount: number;
    minElevation: number;
    maxElevation: number;
    waterLevel: number | null;
  } {
    const box = options.bounds
      ? parseBoundsInput(options.bounds, "terrain.generate.bounds")
      : { min: [-32, 0, -32] as [number, number, number], max: [32, 24, 32] as [number, number, number] };

    const x0 = Math.floor(box.min[0]);
    const x1 = Math.floor(box.max[0]);
    const z0 = Math.floor(box.min[2]);
    const z1 = Math.floor(box.max[2]);
    const w = Math.max(2, x1 - x0 + 1);
    const d = Math.max(2, z1 - z0 + 1);
    if (w * d > 160_000) {
      throw new Error(`terrain.generate() area ${w}x${d} exceeds maximum 400x400 grid.`);
    }

    const preset: TerrainPreset = options.preset ?? "rolling_hills";
    const seed = Math.floor(options.seed ?? 2026);
    const baseY = options.baseY ?? Math.floor(box.min[1]);
    const defaultAmp =
      preset === "alpine" || preset === "karst_peaks"
        ? 26
        : preset === "coastal_cliffs" || preset === "mesa"
          ? 20
          : preset === "river_valley"
            ? 16
            : 12;
    const amplitude = Math.max(1, options.amplitude ?? defaultAmp);
    const freq = options.frequency ?? (preset === "karst_peaks" ? 0.032 : 0.02);
    const octaves = clamp(Math.floor(options.octaves ?? 5), 1, 7);
    const ridgeWeight = clamp(
      options.ridgeWeight ??
        (preset === "alpine"
          ? 0.72
          : preset === "karst_peaks"
            ? 0.85
            : preset === "rolling_hills"
              ? 0.22
              : 0.42),
      0,
      1,
    );
    const warpStrength = options.warpStrength ?? 10;

    const heights = new Float32Array(w * d);

    // 1. Domain-Warped fBm + Ridged Multifractal Synthesis
    for (let iz = 0; iz < d; iz++) {
      const pz = z0 + iz;
      for (let ix = 0; ix < w; ix++) {
        const px = x0 + ix;
        const wx =
          px + warpStrength * fbm3D(px * freq * 0.7, 1.1, pz * freq * 0.7, 3, 2.0, 0.5, seed + 17);
        const wz =
          pz + warpStrength * fbm3D(px * freq * 0.7 + 5.2, 2.7, pz * freq * 0.7 + 1.3, 3, 2.0, 0.5, seed + 53);

        const smoothN = fbm3D(wx * freq, 0, wz * freq, octaves, 2.02, 0.5, seed) * 0.5 + 0.5;
        const ridgeN = ridgedMultifractal2D(wx * freq, wz * freq, octaves, seed + 311);
        let elevNorm = lerp(smoothN, ridgeN, ridgeWeight);

        if (preset === "river_valley") {
          const meander =
            Math.sin(pz * 0.055 + 1.8 * fbm3D(px * 0.02, 0, pz * 0.02, 2, 2.0, 0.5, seed + 91)) *
            (w * 0.18);
          const centerX = (x0 + x1) * 0.5 + meander;
          const distRiver = Math.abs(px - centerX) / Math.max(6, w * 0.24);
          const channel = smoothstep(0, 1, clamp(distRiver, 0, 1));
          elevNorm = elevNorm * (0.25 + 0.75 * channel) - (1 - channel) * 0.18;
        } else if (preset === "coastal_cliffs") {
          const coast = clamp((px - x0) / Math.max(1, w - 1), 0, 1);
          const cliffStep = smoothstep(0.28, 0.52, coast + 0.14 * (smoothN - 0.5));
          elevNorm = cliffStep * (0.55 + 0.45 * elevNorm) - (1 - cliffStep) * 0.2;
        } else if (preset === "mesa") {
          // Terraced plateau quantization
          const steps = 4;
          const terraced = Math.floor(elevNorm * steps) / steps + 0.25 * ((elevNorm * steps) % 1);
          elevNorm = lerp(elevNorm, terraced, 0.78);
        }

        heights[iz * w + ix] = baseY + elevNorm * amplitude;
      }
    }

    // 2. Lagrangian Particle Hydraulic Erosion + Thermal Talus Relaxation
    const droplets = Math.max(
      0,
      Math.min(12_000, Math.floor(options.erosionIterations ?? Math.min(1800, Math.round(w * d * 0.35)))),
    );
    if (droplets > 0 && w >= 6 && d >= 6) {
      this.runHydraulicErosion(heights, w, d, droplets, seed + 701);
      this.runThermalRelaxation(heights, w, d, 3, 1.15);
    }

    this.grid = heights;
    this.minX = x0;
    this.minZ = z0;
    this.width = w;
    this.depth = d;

    const waterLevel =
      options.waterLevel !== undefined
        ? Math.floor(options.waterLevel)
        : preset === "river_valley" || preset === "coastal_cliffs"
          ? Math.round(baseY + amplitude * 0.22)
          : null;
    this.waterLevel = waterLevel;

    // 3. Slope / Curvature / Elevation Strata Voxelization
    return this.voxelizeHeightfield(options, waterLevel);
  }

  private runHydraulicErosion(
    heights: Float32Array,
    w: number,
    d: number,
    droplets: number,
    seed: number,
  ): void {
    const rand = makePrng(seed);
    const maxSteps = 32;
    const inertia = 0.12;
    const capacityFactor = 3.2;
    const minSlope = 0.015;
    const erodeSpeed = 0.28;
    const depositSpeed = 0.28;
    const evaporateSpeed = 0.025;
    const gravity = 4.0;

    const sampleHeightAndGrad = (x: number, z: number) => {
      const ix = Math.floor(x);
      const iz = Math.floor(z);
      const fx = x - ix;
      const fz = z - iz;
      const idx00 = iz * w + ix;
      const h00 = heights[idx00]!;
      const h10 = heights[idx00 + 1]!;
      const h01 = heights[idx00 + w]!;
      const h11 = heights[idx00 + w + 1]!;
      const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
      const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const h = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
      return { h, gx, gz, ix, iz, fx, fz };
    };

    const addBilinear = (ix: number, iz: number, fx: number, fz: number, delta: number) => {
      const idx00 = iz * w + ix;
      heights[idx00] = heights[idx00]! + delta * (1 - fx) * (1 - fz);
      heights[idx00 + 1] = heights[idx00 + 1]! + delta * fx * (1 - fz);
      heights[idx00 + w] = heights[idx00 + w]! + delta * (1 - fx) * fz;
      heights[idx00 + w + 1] = heights[idx00 + w + 1]! + delta * fx * fz;
    };

    for (let drop = 0; drop < droplets; drop++) {
      let px = 1 + rand() * (w - 3);
      let pz = 1 + rand() * (d - 3);
      let dirX = 0;
      let dirZ = 0;
      let speed = 1.0;
      let water = 1.0;
      let sediment = 0.0;

      for (let step = 0; step < maxSteps; step++) {
        const cur = sampleHeightAndGrad(px, pz);
        dirX = dirX * inertia - cur.gx * (1 - inertia);
        dirZ = dirZ * inertia - cur.gz * (1 - inertia);
        const len = Math.hypot(dirX, dirZ);
        if (len < 1e-6) {
          const angle = rand() * Math.PI * 2;
          dirX = Math.cos(angle);
          dirZ = Math.sin(angle);
        } else {
          dirX /= len;
          dirZ /= len;
        }

        const nx = px + dirX;
        const nz = pz + dirZ;
        if (nx < 1 || nx >= w - 2 || nz < 1 || nz >= d - 2) break;

        const nextH = sampleHeightAndGrad(nx, nz).h;
        const deltaH = nextH - cur.h;
        const capacity = Math.max(-deltaH, minSlope) * speed * water * capacityFactor;

        if (sediment > capacity || deltaH > 0) {
          const deposit =
            deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - capacity) * depositSpeed;
          sediment -= deposit;
          addBilinear(cur.ix, cur.iz, cur.fx, cur.fz, deposit);
        } else {
          const erode = Math.min((capacity - sediment) * erodeSpeed, -deltaH);
          sediment += erode;
          addBilinear(cur.ix, cur.iz, cur.fx, cur.fz, -erode);
        }

        speed = Math.sqrt(Math.max(0.01, speed * speed - deltaH * gravity));
        water *= 1 - evaporateSpeed;
        px = nx;
        pz = nz;
      }
    }
  }

  private runThermalRelaxation(
    heights: Float32Array,
    w: number,
    d: number,
    passes: number,
    talusThreshold: number,
  ): void {
    const offsets: readonly [number, number][] = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    for (let p = 0; p < passes; p++) {
      for (let iz = 1; iz < d - 1; iz++) {
        for (let ix = 1; ix < w - 1; ix++) {
          const idx = iz * w + ix;
          const h = heights[idx]!;
          for (const [dx, dz] of offsets) {
            const nIdx = (iz + dz) * w + (ix + dx);
            const diff = h - heights[nIdx]!;
            if (diff > talusThreshold) {
              const transfer = (diff - talusThreshold) * 0.2;
              heights[idx] = heights[idx]! - transfer;
              heights[nIdx] = heights[nIdx]! + transfer;
            }
          }
        }
      }
    }
  }

  private voxelizeHeightfield(
    options: TerrainGenerateOptions,
    waterLevel: number | null,
  ): {
    placedCount: number;
    minElevation: number;
    maxElevation: number;
    waterLevel: number | null;
  } {
    const heights = this.grid!;
    const w = this.width;
    const d = this.depth;
    const x0 = this.minX;
    const z0 = this.minZ;
    const off = this.host.getOffset();

    const preset = options.preset ?? "rolling_hills";
    const crustDepth = Math.max(2, Math.min(16, Math.floor(options.crustDepth ?? 4)));
    const element = options.element?.trim() || "terrain";
    const fitSlabs = Boolean(options.fitSlabs);

    const topMat = this.host.validateMaterial(
      options.topMaterial ?? (preset === "mesa" ? "red_sand" : "grass_block"),
    );
    const soilMat = this.host.validateMaterial(
      options.soilMaterial ?? (preset === "mesa" ? "terracotta" : "dirt"),
    );
    const cliffMat = this.host.validateMaterial(
      options.cliffMaterial ?? (preset === "mesa" ? "orange_terracotta" : "stone"),
    );
    const talusMat = this.host.validateMaterial(
      preset === "mesa" ? "red_sandstone" : "andesite",
    );
    const mossMat = this.host.validateMaterial("moss_block");
    const sandMat = this.host.validateMaterial(preset === "mesa" ? "red_sand" : "sand");
    const gravelMat = this.host.validateMaterial("gravel");
    const snowMat = this.host.validateMaterial("snow_block");
    const waterMat = this.host.validateMaterial("water");

    let minElev = Infinity;
    let maxElev = -Infinity;
    for (let i = 0; i < heights.length; i++) {
      const h = heights[i]!;
      if (h < minElev) minElev = h;
      if (h > maxElev) maxElev = h;
    }

    const snowLine =
      options.snowLine !== undefined
        ? options.snowLine
        : preset === "alpine"
          ? minElev + (maxElev - minElev) * 0.68
          : Infinity;

    let placedCount = 0;

    for (let iz = 0; iz < d; iz++) {
      const lz = z0 + iz;
      for (let ix = 0; ix < w; ix++) {
        const lx = x0 + ix;
        const idx = iz * w + ix;
        const h = heights[idx]!;
        const surfY = Math.floor(h);
        const frac = h - surfY;

        const hL = heights[iz * w + Math.max(0, ix - 1)]!;
        const hR = heights[iz * w + Math.min(w - 1, ix + 1)]!;
        const hD = heights[Math.max(0, iz - 1) * w + ix]!;
        const hU = heights[Math.min(d - 1, iz + 1) * w + ix]!;
        const slope = Math.hypot((hR - hL) * 0.5, (hU - hD) * 0.5);
        // Laplacian > 0 indicates concave gully / valley floor
        const laplacian = (hL + hR + hD + hU) * 0.25 - h;

        // Ensure vertical continuity against steep neighbors
        const minNeighborY = Math.floor(Math.min(hL, hR, hD, hU));
        const bottomY = Math.min(surfY - crustDepth + 1, minNeighborY - 1);

        let surfaceBlock = topMat;
        let subBlock = soilMat;

        if (slope > 1.25) {
          surfaceBlock = cliffMat;
          subBlock = cliffMat;
        } else if (slope > 0.82) {
          surfaceBlock = talusMat;
          subBlock = cliffMat;
        } else if (waterLevel !== null && surfY <= waterLevel + 1) {
          surfaceBlock = surfY < waterLevel - 1 ? gravelMat : sandMat;
          subBlock = sandMat;
        } else if (h >= snowLine && slope <= 0.95) {
          surfaceBlock = snowMat;
          subBlock = cliffMat;
        } else if (preset !== "mesa" && laplacian > 0.12 && slope < 0.55) {
          surfaceBlock = mossMat;
        }

        const wx = lx + off.x;
        const wz = lz + off.z;

        for (let y = bottomY; y <= surfY; y++) {
          const mat =
            y === surfY
              ? surfaceBlock
              : y >= surfY - 2
                ? subBlock
                : cliffMat;
          this.host.placeWorld(wx, y + off.y, wz, mat, undefined, element);
          placedCount++;
        }

        if (
          fitSlabs &&
          frac >= 0.52 &&
          slope < 0.7 &&
          (waterLevel === null || surfY > waterLevel)
        ) {
          const fam = resolveSubBlockFamily(surfaceBlock, this.host.isValidMaterial);
          if (fam.slab) {
            this.host.placeWorld(wx, surfY + 1 + off.y, wz, fam.slab, { half: "bottom" }, element);
            placedCount++;
          }
        }

        if (waterLevel !== null && surfY < waterLevel) {
          for (let wy = surfY + 1; wy <= waterLevel; wy++) {
            this.host.placeWorld(wx, wy + off.y, wz, waterMat, undefined, element);
            placedCount++;
          }
        }
      }
    }

    return {
      placedCount,
      minElevation: Math.floor(minElev),
      maxElevation: Math.floor(maxElev),
      waterLevel,
    };
  }

  /**
   * Couple an architectural footprint to uneven terrain via 2D Polygon SDF grading:
   * - Flattens interior strictly to `targetY`
   * - Smoothly blends surrounding embankment with C1 Hermite curve OR
   * - Automatically builds buttressed stone retaining walls or timber stilts on steep drops!
   */
  public gradeFootprint(
    optionsOrBounds: GradeFootprintOptions | BoundsInput,
    maybeTargetY?: number,
  ): { targetY: number; placedCount: number; retainingBlocks: number } {
    const opts: GradeFootprintOptions =
      typeof optionsOrBounds === "object" &&
      optionsOrBounds !== null &&
      !Array.isArray(optionsOrBounds) &&
      ("footprint" in optionsOrBounds ||
        "bounds" in optionsOrBounds ||
        "targetY" in optionsOrBounds ||
        "supportStyle" in optionsOrBounds)
        ? (optionsOrBounds as GradeFootprintOptions)
        : {
            bounds: optionsOrBounds as BoundsInput,
            ...(maybeTargetY !== undefined ? { targetY: maybeTargetY } : {}),
          };

    let poly: Point2D[];
    let inferredY: number | undefined = opts.targetY;

    if (opts.footprint && opts.footprint.length >= 3) {
      poly = opts.footprint.map(toPoint2);
    } else if (opts.bounds) {
      const box = parseBoundsInput(opts.bounds, "terrain.gradeFootprint.bounds");
      poly = [
        [box.min[0], box.min[2]],
        [box.max[0] + 1, box.min[2]],
        [box.max[0] + 1, box.max[2] + 1],
        [box.min[0], box.max[2] + 1],
      ];
      if (inferredY === undefined) inferredY = Math.floor(box.min[1]);
    } else {
      throw new Error("terrain.gradeFootprint() requires `footprint` or `bounds`.");
    }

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

    // Compute median terrain elevation inside polygon if `targetY` was not specified
    if (inferredY === undefined) {
      const samples: number[] = [];
      for (let z = Math.floor(minZ); z <= Math.ceil(maxZ); z++) {
        for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) {
          if (pointInPolygon2D(x + 0.5, z + 0.5, poly)) {
            samples.push(this.heightAt(x, z));
          }
        }
      }
      samples.sort((a, b) => a - b);
      inferredY =
        samples.length > 0 ? Math.round(samples[Math.floor(samples.length * 0.55)]!) : 0;
    }

    const targetY = Math.floor(inferredY);
    const blendRadius = Math.max(1, Math.min(20, Math.floor(opts.blendRadius ?? 6)));
    const supportStyle: GradeSupportStyle = opts.supportStyle ?? "auto";
    const wallThreshold = opts.wallThreshold ?? 2.5;
    const clearAbove = Math.max(2, Math.floor(opts.clearAbove ?? 12));
    const element = opts.element?.trim() || "foundation";

    const padMat = this.host.validateMaterial(opts.padMaterial ?? "cobblestone");
    const turfMat = this.host.validateMaterial("grass_block");
    const soilMat = this.host.validateMaterial("dirt");
    const wallMat = this.host.validateMaterial(opts.wallMaterial ?? "stone_bricks");
    const wallFamily = resolveSubBlockFamily(wallMat, this.host.isValidMaterial);
    const stiltMat = this.host.validateMaterial(opts.stiltMaterial ?? "spruce_log");

    const off = this.host.getOffset();
    const gx0 = Math.floor(minX) - blendRadius - 2;
    const gx1 = Math.ceil(maxX) + blendRadius + 2;
    const gz0 = Math.floor(minZ) - blendRadius - 2;
    const gz1 = Math.ceil(maxZ) + blendRadius + 2;

    let placedCount = 0;
    let retainingBlocks = 0;

    for (let lz = gz0; lz <= gz1; lz++) {
      for (let lx = gx0; lx <= gx1; lx++) {
        const { inwardDist, outwardNx, outwardNz } = polygonInwardDistance2D(
          lx + 0.5,
          lz + 0.5,
          poly,
        );
        if (inwardDist < -blendRadius) continue;

        const origH = this.heightAt(lx, lz);
        const origY = Math.floor(origH);
        const delta = targetY - origH;
        const wx = lx + off.x;
        const wz = lz + off.z;

        if (inwardDist >= 0) {
          // Inside building pad: clear obstructions above targetY & build solid foundation or stilt deck
          for (let cy = targetY + 1; cy <= Math.max(origY + 2, targetY + clearAbove); cy++) {
            const existing = this.host.getWorldVoxel(wx, cy + off.y, wz);
            if (existing) {
              this.host.placeWorld(wx, cy + off.y, wz, "minecraft:air");
            }
          }

          const useStilts =
            supportStyle === "stilts" ||
            (supportStyle === "auto" &&
              this.waterLevel !== null &&
              origY < this.waterLevel &&
              delta >= wallThreshold);

          if (useStilts && delta >= 2) {
            // Timber deck slab/planks at targetY + structural corner/grid piles down to seabed/ground
            this.host.placeWorld(wx, targetY + off.y, wz, padMat, undefined, element);
            placedCount++;
            const onPileGrid =
              (inwardDist <= 1.1 && (Math.abs(lx) + Math.abs(lz)) % 3 === 0) ||
              (Math.abs(lx) % 4 === 0 && Math.abs(lz) % 4 === 0);
            if (onPileGrid) {
              for (let py = Math.min(origY, targetY - 1); py < targetY; py++) {
                this.host.placeWorld(wx, py + off.y, wz, stiltMat, { axis: "y" }, element);
                placedCount++;
                retainingBlocks++;
              }
            }
          } else {
            // Solid masonry/earth terrace down to original ground
            const fillBottom = Math.min(origY, targetY - 2);
            const isPerimeter = inwardDist <= 1.1 && Math.abs(delta) >= wallThreshold;
            for (let py = fillBottom; py <= targetY; py++) {
              const mat = isPerimeter || py === targetY ? (isPerimeter ? wallMat : padMat) : soilMat;
              this.host.placeWorld(wx, py + off.y, wz, mat, undefined, element);
              placedCount++;
              if (isPerimeter) retainingBlocks++;
            }
          }

          this.writeHeightCell(lx, lz, targetY);
          continue;
        }

        // Outside footprint (`-blendRadius <= inwardDist < 0`): retaining wall buttress OR smooth Hermite embankment
        const outDist = -inwardDist;
        const steepDrop = Math.abs(delta) >= wallThreshold && supportStyle !== "embankment";

        if (steepDrop && supportStyle !== "stilts" && outDist <= 1.25 && delta > 0) {
          // Projecting counterfort buttress every 4 blocks along the retaining wall!
          const isButtress = (Math.abs(lx) + Math.abs(lz)) % 4 === 0;
          if (isButtress) {
            const buttressTop = targetY - 1;
            for (let py = origY; py <= buttressTop; py++) {
              this.host.placeWorld(wx, py + off.y, wz, wallMat, undefined, element);
              placedCount++;
              retainingBlocks++;
            }
            if (wallFamily.stairs) {
              const facing =
                Math.abs(outwardNx) >= Math.abs(outwardNz)
                  ? outwardNx > 0
                    ? ("west" as const)
                    : ("east" as const)
                  : outwardNz > 0
                    ? ("north" as const)
                    : ("south" as const);
              const capState: BlockState = { facing, half: "bottom" };
              this.host.placeWorld(wx, buttressTop + 1 + off.y, wz, wallFamily.stairs, capState, element);
              placedCount++;
              retainingBlocks++;
            }
          }
          continue;
        }

        // Smooth C1 Hermite embankment grading
        const t = smoothstep(0, blendRadius, outDist);
        const gradedH = lerp(targetY, origH, t);
        const gradedY = Math.round(gradedH);

        if (gradedY > origY) {
          for (let py = origY; py <= gradedY; py++) {
            const mat = py === gradedY ? turfMat : soilMat;
            this.host.placeWorld(wx, py + off.y, wz, mat, undefined, element);
            placedCount++;
          }
        } else if (gradedY < origY) {
          for (let cy = gradedY + 1; cy <= origY + 2; cy++) {
            this.host.placeWorld(wx, cy + off.y, wz, "minecraft:air");
          }
          const cutWall = origY - gradedY >= wallThreshold && outDist <= 1.4;
          this.host.placeWorld(
            wx,
            gradedY + off.y,
            wz,
            cutWall ? wallMat : turfMat,
            undefined,
            element,
          );
          placedCount++;
        }

        this.writeHeightCell(lx, lz, gradedH);
      }
    }

    return { targetY, placedCount, retainingBlocks };
  }

  private writeHeightCell(lx: number, lz: number, newH: number): void {
    if (!this.grid) return;
    const ix = Math.floor(lx) - this.minX;
    const iz = Math.floor(lz) - this.minZ;
    if (ix >= 0 && ix < this.width && iz >= 0 && iz < this.depth) {
      this.grid[iz * this.width + ix] = newH;
    }
  }
}

export type TerrainNamespace = {
  readonly generate: (options?: TerrainGenerateOptions) => {
    placedCount: number;
    minElevation: number;
    maxElevation: number;
    waterLevel: number | null;
  };
  readonly gradeFootprint: (
    optionsOrBounds: GradeFootprintOptions | BoundsInput,
    maybeTargetY?: number,
  ) => { targetY: number; placedCount: number; retainingBlocks: number };
  readonly heightAt: (x: number, z: number) => number;
  readonly slopeAt: (x: number, z: number) => number;
};

export function createTerrainNamespace(controller: TerrainController): TerrainNamespace {
  return Object.freeze({
    generate: (options) => controller.generate(options),
    gradeFootprint: (optionsOrBounds, maybeTargetY) =>
      controller.gradeFootprint(optionsOrBounds, maybeTargetY),
    heightAt: (x, z) => controller.heightAt(x, z),
    slopeAt: (x, z) => controller.slopeAt(x, z),
  });
}

/** Allow convenient point [x, y, z] tuple conversion when needed externally. */
export { toVec3 };
