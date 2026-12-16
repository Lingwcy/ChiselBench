import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { bareBlockId } from "./functional-features.ts";

export type GeometricRichnessReport = {
  /** Fraction of voxels using non-cube architectural detail/trim blocks (stairs, slabs, fences, walls, logs, panes, lanterns, etc.). */
  readonly subBlockDetailRatio: number;
  /** Mean normalized depth standard deviation across the 4 cardinal facades (+X, -X, +Z, -Z); flat box = 0. */
  readonly facadeRelief: number;
  /** Mean non-rectangular silhouette void ratio across Top (XZ), Front (XY), and Side (ZY) projections; solid box = 0. */
  readonly silhouetteNonBoxiness: number;
  /** Normalized Shannon entropy of block-category distribution in [0, 1]; monochrome box = 0. */
  readonly materialEntropy: number;
  /** Composite deterministic Architectural Geometric Sophistication score in [0, 100]. */
  readonly agsScore: number;
  /** True when geometry exhibits minimal-box reward hacking (flat walls, no sub-block trim, rectangular silhouette). */
  readonly isMinimalBox: boolean;
};

const DETAIL_BLOCK_KEYWORDS = [
  "stairs",
  "slab",
  "fence",
  "wall",
  "trapdoor",
  "pane",
  "bars",
  "lantern",
  "torch",
  "campfire",
  "door",
  "pillar",
  "log",
  "leaves",
  "flower",
  "bookshelf",
  "barrel",
  "carpet",
  "banner",
  "chain",
  "candle",
  "rail",
  "sign",
  "pot",
  "glass",
  "amethyst",
  "crystal",
];

function isArchitecturalDetailBlock(type: string): boolean {
  const b = bareBlockId(type);
  return DETAIL_BLOCK_KEYWORDS.some((kw) => b.includes(kw));
}

function blockCategory(type: string): string {
  const b = bareBlockId(type);
  if (b.includes("stairs")) return "stairs";
  if (b.includes("slab")) return "slab";
  if (b.includes("door")) return "door";
  if (b.includes("glass")) return "glass";
  if (b.includes("lantern") || b.includes("torch") || b.includes("glow") || b.includes("campfire")) {
    return "light";
  }
  if (b.includes("fence") || b.includes("wall") || b.includes("bars") || b.includes("trapdoor")) {
    return "trim";
  }
  if (b.includes("log") || b.includes("wood")) return "log";
  if (b.includes("planks") || b.includes("bookshelf") || b.includes("barrel")) return "timber";
  if (b.includes("leaves") || b.includes("grass") || b.includes("moss") || b.includes("flower")) {
    return "foliage";
  }
  if (b.includes("water")) return "water";
  if (b.includes("terracotta") || b.includes("concrete") || b.includes("wool")) return "ceramic";
  if (b.includes("stone") || b.includes("brick") || b.includes("andesite") || b.includes("deepslate") || b.includes("cobble")) {
    return "masonry";
  }
  return b;
}

function stdDev(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Computes deterministic Architectural Geometric Sophistication (AGS) to detect and penalize
 * defensive "minimal-box reward hacking" (flat walls, flat roofs, zero trim detail).
 */
export function evaluateGeometricRichness(
  entries: readonly VoxelSceneEntry[],
): GeometricRichnessReport {
  const solid = entries.filter((e) => e.type !== "minecraft:air");
  if (solid.length === 0) {
    return {
      subBlockDetailRatio: 0,
      facadeRelief: 0,
      silhouetteNonBoxiness: 0,
      materialEntropy: 0,
      agsScore: 0,
      isMinimalBox: true,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let detailCount = 0;

  const catCounts = new Map<string, number>();
  const topSet = new Set<string>();
  const frontSet = new Set<string>();
  const sideSet = new Set<string>();

  // Cardinal facade depth maps: key -> extremal coordinate
  const northMinZ = new Map<string, number>();
  const southMaxZ = new Map<string, number>();
  const westMinX = new Map<string, number>();
  const eastMaxX = new Map<string, number>();

  for (const e of solid) {
    if (e.x < minX) minX = e.x;
    if (e.x > maxX) maxX = e.x;
    if (e.y < minY) minY = e.y;
    if (e.y > maxY) maxY = e.y;
    if (e.z < minZ) minZ = e.z;
    if (e.z > maxZ) maxZ = e.z;

    if (isArchitecturalDetailBlock(e.type)) detailCount++;

    const cat = blockCategory(e.type);
    catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);

    topSet.add(`${e.x},${e.z}`);
    frontSet.add(`${e.x},${e.y}`);
    sideSet.add(`${e.z},${e.y}`);

    const xyKey = `${e.x},${e.y}`;
    const prevN = northMinZ.get(xyKey);
    if (prevN === undefined || e.z < prevN) northMinZ.set(xyKey, e.z);
    const prevS = southMaxZ.get(xyKey);
    if (prevS === undefined || e.z > prevS) southMaxZ.set(xyKey, e.z);

    const zyKey = `${e.z},${e.y}`;
    const prevW = westMinX.get(zyKey);
    if (prevW === undefined || e.x < prevW) westMinX.set(zyKey, e.x);
    const prevE = eastMaxX.get(zyKey);
    if (prevE === undefined || e.x > prevE) eastMaxX.set(zyKey, e.x);
  }

  const spanX = Math.max(1, maxX - minX + 1);
  const spanY = Math.max(1, maxY - minY + 1);
  const spanZ = Math.max(1, maxZ - minZ + 1);

  const subBlockDetailRatio = Math.round((detailCount / solid.length) * 1000) / 1000;

  // Mean depth std-dev across the 4 cardinal elevations (flat box = 0)
  const rawRelief =
    (stdDev(Array.from(northMinZ.values())) +
      stdDev(Array.from(southMaxZ.values())) +
      stdDev(Array.from(westMinX.values())) +
      stdDev(Array.from(eastMaxX.values()))) /
    4;
  const facadeRelief = Math.round(rawRelief * 1000) / 1000;

  // Multi-view silhouette non-boxiness: 1 - filled / boundingRectArea
  const voidTop = 1 - topSet.size / (spanX * spanZ);
  const voidFront = 1 - frontSet.size / (spanX * spanY);
  const voidSide = 1 - sideSet.size / (spanZ * spanY);
  const silhouetteNonBoxiness = Math.round(((voidTop + voidFront + voidSide) / 3) * 1000) / 1000;

  // Normalized Shannon entropy of block categories
  let shannon = 0;
  for (const cnt of catCounts.values()) {
    const p = cnt / solid.length;
    if (p > 0) shannon -= p * Math.log2(p);
  }
  // Saturate reference entropy at log2(6) ~= 2.585 bits (6 balanced architectural categories)
  const materialEntropy = Math.round(Math.min(1, shannon / Math.log2(6)) * 1000) / 1000;

  // Saturating component sub-scores (each in [0, 1]) calibrated on real Minecraft builds
  const detailSub = Math.min(1, subBlockDetailRatio / 0.25);
  const reliefSub = Math.min(1, facadeRelief / 1.5);
  const silhouetteSub = Math.min(1, silhouetteNonBoxiness / 0.28);
  const entropySub = Math.min(1, materialEntropy / 0.72);

  const agsScore =
    Math.round((0.3 * detailSub + 0.3 * reliefSub + 0.25 * silhouetteSub + 0.15 * entropySub) * 1000) /
    10;

  const isMinimalBox =
    subBlockDetailRatio < 0.05 && facadeRelief < 0.25 && silhouetteNonBoxiness < 0.08;

  return {
    subBlockDetailRatio,
    facadeRelief,
    silhouetteNonBoxiness,
    materialEntropy,
    agsScore,
    isMinimalBox,
  };
}
