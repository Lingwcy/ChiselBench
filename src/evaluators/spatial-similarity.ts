import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { bareBlockId } from "./functional-features.ts";

export type SpatialSimilarityReport = {
  /** Translation-aligned 3D voxel occupancy Intersection-over-Union in [0, 1]. */
  readonly occupancyIoU: number;
  /** Mean 2D silhouette IoU across Top (XZ), Front (XY), and Side (ZY) orthographic projections in [0, 1]. */
  readonly orthoViewIoU: number;
  readonly orthoViews: {
    readonly topXZ: number;
    readonly frontXY: number;
    readonly sideZY: number;
  };
  /** Symmetric surface Chamfer distance (in voxels) after min-corner translation alignment. */
  readonly surfaceChamferDist: number;
  /** Cosine similarity of normalized block-category histograms in [0, 1]. */
  readonly paletteCosineSim: number;
};

type Vec3 = readonly [number, number, number];

function minCorner(entries: readonly VoxelSceneEntry[]): Vec3 {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  for (const e of entries) {
    if (e.x < minX) minX = e.x;
    if (e.y < minY) minY = e.y;
    if (e.z < minZ) minZ = e.z;
  }
  return [minX, minY, minZ];
}

function normalizeCoords(entries: readonly VoxelSceneEntry[]): Vec3[] {
  const solid = entries.filter((e) => e.type !== "minecraft:air");
  if (solid.length === 0) return [];
  const [mx, my, mz] = minCorner(solid);
  const seen = new Set<string>();
  const pts: Vec3[] = [];
  for (const e of solid) {
    const x = e.x - mx;
    const y = e.y - my;
    const z = e.z - mz;
    const k = `${x},${y},${z}`;
    if (!seen.has(k)) {
      seen.add(k);
      pts.push([x, y, z]);
    }
  }
  return pts;
}

function setIoU(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const k of a) {
    if (b.has(k)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : Math.round((inter / union) * 10000) / 10000;
}

function extractSurfaceVoxels(pts: readonly Vec3[], maxSamples = 600): Vec3[] {
  const occupied = new Set(pts.map(([x, y, z]) => `${x},${y},${z}`));
  const surface: Vec3[] = [];
  const dirs: readonly Vec3[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  for (const p of pts) {
    let exposed = false;
    for (const [dx, dy, dz] of dirs) {
      if (!occupied.has(`${p[0] + dx},${p[1] + dy},${p[2] + dz}`)) {
        exposed = true;
        break;
      }
    }
    if (exposed) surface.push(p);
  }
  if (surface.length <= maxSamples) return surface;
  // Deterministic uniform stride subsampling for O(1) bounded latency
  const sampled: Vec3[] = [];
  const step = surface.length / maxSamples;
  for (let i = 0; i < maxSamples; i++) {
    sampled.push(surface[Math.floor(i * step)]!);
  }
  return sampled;
}

function directedChamfer(from: readonly Vec3[], to: readonly Vec3[]): number {
  if (from.length === 0 || to.length === 0) return Infinity;
  let sum = 0;
  for (const a of from) {
    let bestSq = Infinity;
    for (const b of to) {
      const dx = a[0] - b[0];
      const dy = a[1] - b[1];
      const dz = a[2] - b[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestSq) {
        bestSq = d2;
        if (d2 === 0) break;
      }
    }
    sum += Math.sqrt(bestSq);
  }
  return sum / from.length;
}

function blockCategory(blockId: string): string {
  const b = bareBlockId(blockId);
  if (b.includes("door")) return "door";
  if (b.includes("glass")) return "glass";
  if (b.includes("lantern") || b.includes("torch") || b.includes("glow") || b.includes("campfire")) {
    return "light";
  }
  if (b.includes("stairs")) return "stairs";
  if (b.includes("slab")) return "slab";
  if (b.includes("fence") || b.includes("wall")) return "railing";
  if (b.includes("log") || b.includes("wood") || b.includes("planks")) return "timber";
  if (b.includes("stone") || b.includes("brick") || b.includes("andesite") || b.includes("deepslate") || b.includes("cobble")) {
    return "masonry";
  }
  if (b.includes("leaves") || b.includes("grass") || b.includes("moss") || b.includes("flower")) {
    return "foliage";
  }
  if (b.includes("water")) return "water";
  if (b.includes("terracotta") || b.includes("concrete") || b.includes("wool")) return "ceramic";
  return b;
}

function paletteCosine(a: readonly VoxelSceneEntry[], b: readonly VoxelSceneEntry[]): number {
  const solidA = a.filter((e) => e.type !== "minecraft:air");
  const solidB = b.filter((e) => e.type !== "minecraft:air");
  if (solidA.length === 0 && solidB.length === 0) return 1;
  if (solidA.length === 0 || solidB.length === 0) return 0;
  const histA = new Map<string, number>();
  const histB = new Map<string, number>();
  for (const e of solidA) {
    const c = blockCategory(e.type);
    histA.set(c, (histA.get(c) ?? 0) + 1);
  }
  for (const e of solidB) {
    const c = blockCategory(e.type);
    histB.set(c, (histB.get(c) ?? 0) + 1);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of histA) {
    normA += v * v;
    const vb = histB.get(k);
    if (vb) dot += v * vb;
  }
  for (const v of histB.values()) normB += v * v;
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : Math.round((dot / denom) * 10000) / 10000;
}

/**
 * Computes translation-invariant 3D geometric & semantic similarity metrics between a candidate
 * voxel scene and a reference ground-truth scene (3DCodeBench / 3DHarnessBench parity).
 */
export function computeSpatialSimilarity(
  candidate: readonly VoxelSceneEntry[],
  reference: readonly VoxelSceneEntry[],
): SpatialSimilarityReport {
  const ptsA = normalizeCoords(candidate);
  const ptsB = normalizeCoords(reference);

  const occA = new Set(ptsA.map(([x, y, z]) => `${x},${y},${z}`));
  const occB = new Set(ptsB.map(([x, y, z]) => `${x},${y},${z}`));
  const occupancyIoU = setIoU(occA, occB);

  const topA = new Set(ptsA.map(([x, , z]) => `${x},${z}`));
  const topB = new Set(ptsB.map(([x, , z]) => `${x},${z}`));
  const frontA = new Set(ptsA.map(([x, y]) => `${x},${y}`));
  const frontB = new Set(ptsB.map(([x, y]) => `${x},${y}`));
  const sideA = new Set(ptsA.map(([, y, z]) => `${y},${z}`));
  const sideB = new Set(ptsB.map(([, y, z]) => `${y},${z}`));

  const topXZ = setIoU(topA, topB);
  const frontXY = setIoU(frontA, frontB);
  const sideZY = setIoU(sideA, sideB);
  const orthoViewIoU = Math.round(((topXZ + frontXY + sideZY) / 3) * 10000) / 10000;

  let surfaceChamferDist = 0;
  if (ptsA.length === 0 && ptsB.length === 0) {
    surfaceChamferDist = 0;
  } else if (ptsA.length === 0 || ptsB.length === 0) {
    surfaceChamferDist = 999;
  } else {
    const surfA = extractSurfaceVoxels(ptsA);
    const surfB = extractSurfaceVoxels(ptsB);
    const dAB = directedChamfer(surfA, surfB);
    const dBA = directedChamfer(surfB, surfA);
    surfaceChamferDist = Math.round(((dAB + dBA) / 2) * 1000) / 1000;
  }

  return {
    occupancyIoU,
    orthoViewIoU,
    orthoViews: { topXZ, frontXY, sideZY },
    surfaceChamferDist,
    paletteCosineSim: paletteCosine(candidate, reference),
  };
}
