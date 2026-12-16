import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { bareBlockId, computeBoundingBox } from "../evaluators/functional-features.ts";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function blockColor(blockId: string): string {
  const b = bareBlockId(blockId);
  if (b.includes("water")) return "#3b82f6";
  if (b.includes("glass")) return "#93c5fd";
  if (b.includes("lantern") || b.includes("torch") || b.includes("glow") || b.includes("campfire")) {
    return "#f59e0b";
  }
  if (b.includes("cherry") || b.includes("pink")) return "#f472b6";
  if (b.includes("amethyst") || b.includes("purple")) return "#a855f7";
  if (b.includes("prismarine") || b.includes("oxidized") || b.includes("copper")) return "#0d9488";
  if (b.includes("leaves") || b.includes("grass") || b.includes("moss")) return "#22c55e";
  if (b.includes("red") || b.includes("brick") && !b.includes("stone") && !b.includes("deepslate")) {
    return "#dc2626";
  }
  if (b.includes("dark_oak") || b.includes("spruce")) return "#78350f";
  if (b.includes("oak") || b.includes("birch") || b.includes("planks") || b.includes("bookshelf")) {
    return "#b45309";
  }
  if (b.includes("deepslate") || b.includes("blackstone") || b.includes("obsidian")) return "#334155";
  if (b.includes("quartz") || b.includes("white") || b.includes("snow")) return "#e2e8f0";
  if (b.includes("stone") || b.includes("andesite") || b.includes("cobble")) return "#94a3b8";
  return "#64748b";
}

type Cell = { readonly depth: number; readonly color: string };

function renderProjectionPanel(params: {
  readonly title: string;
  readonly originX: number;
  readonly originY: number;
  readonly panelW: number;
  readonly panelH: number;
  readonly cells: ReadonlyMap<string, Cell>;
  readonly minU: number;
  readonly maxU: number;
  readonly minV: number;
  readonly maxV: number;
  readonly invertV: boolean;
}): string {
  const { title, originX, originY, panelW, panelH, cells, minU, maxU, minV, maxV, invertV } = params;
  const spanU = Math.max(1, maxU - minU + 1);
  const spanV = Math.max(1, maxV - minV + 1);
  const pad = 22;
  const availW = panelW - pad * 2;
  const availH = panelH - pad * 2 - 14;
  const cellSize = Math.max(2, Math.min(14, Math.floor(Math.min(availW / spanU, availH / spanV))));
  const drawW = spanU * cellSize;
  const drawH = spanV * cellSize;
  const startX = originX + Math.floor((panelW - drawW) / 2);
  const startY = originY + 24 + Math.floor((panelH - 28 - drawH) / 2);

  const rects: string[] = [
    `<rect x="${originX}" y="${originY}" width="${panelW}" height="${panelH}" rx="8" fill="#0f172a" stroke="#334155" stroke-width="1"/>`,
    `<text x="${originX + 12}" y="${originY + 18}" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="11" font-weight="600">${title}</text>`,
  ];

  for (const [key, cell] of cells) {
    const [uStr, vStr] = key.split(",");
    const u = Number(uStr);
    const v = Number(vStr);
    const px = startX + (u - minU) * cellSize;
    const py = invertV
      ? startY + (maxV - v) * cellSize
      : startY + (v - minV) * cellSize;
    rects.push(
      `<rect x="${px}" y="${py}" width="${cellSize}" height="${cellSize}" fill="${cell.color}" stroke="#0f172a" stroke-width="0.35"/>`,
    );
  }
  return rects.join("\n  ");
}

function renderIsometricPanel(params: {
  readonly title: string;
  readonly originX: number;
  readonly originY: number;
  readonly panelW: number;
  readonly panelH: number;
  readonly entries: readonly VoxelSceneEntry[];
  readonly min: readonly [number, number, number];
}): string {
  const { title, originX, originY, panelW, panelH, entries, min } = params;
  // Painter's algorithm sort: back-to-front by (x + z, y)
  const sorted = [...entries].sort((a, b) => a.x + a.z - (b.x + b.z) || a.y - b.y);
  const projected = sorted.map((e) => {
    const rx = e.x - min[0];
    const ry = e.y - min[1];
    const rz = e.z - min[2];
    const isoX = (rx - rz) * 0.866;
    const isoY = (rx + rz) * 0.5 - ry;
    return { isoX, isoY, color: blockColor(e.type) };
  });

  let minIx = Infinity;
  let maxIx = -Infinity;
  let minIy = Infinity;
  let maxIy = -Infinity;
  for (const p of projected) {
    if (p.isoX < minIx) minIx = p.isoX;
    if (p.isoX > maxIx) maxIx = p.isoX;
    if (p.isoY < minIy) minIy = p.isoY;
    if (p.isoY > maxIy) maxIy = p.isoY;
  }

  const spanX = Math.max(1, maxIx - minIx + 2);
  const spanY = Math.max(1, maxIy - minIy + 2);
  const scale = Math.max(2, Math.min(10, Math.min((panelW - 36) / spanX, (panelH - 48) / spanY)));
  const offX = originX + (panelW - spanX * scale) / 2 - (minIx - 1) * scale;
  const offY = originY + 26 + (panelH - 36 - spanY * scale) / 2 - (minIy - 1) * scale;

  const shapes: string[] = [
    `<rect x="${originX}" y="${originY}" width="${panelW}" height="${panelH}" rx="8" fill="#0f172a" stroke="#334155" stroke-width="1"/>`,
    `<text x="${originX + 12}" y="${originY + 18}" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="11" font-weight="600">${title}</text>`,
  ];

  // Cap SVG primitives for huge scenes by deterministic stride if > 4000 blocks
  const stride = projected.length > 4000 ? Math.ceil(projected.length / 4000) : 1;
  const r = Math.max(1.2, scale * 0.55);
  for (let i = 0; i < projected.length; i += stride) {
    const p = projected[i]!;
    const cx = Math.round((offX + p.isoX * scale) * 10) / 10;
    const cy = Math.round((offY + p.isoY * scale) * 10) / 10;
    shapes.push(`<rect x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" fill="${p.color}"/>`);
  }
  return shapes.join("\n  ");
}

/**
 * Renders a zero-dependency 4-panel orthographic + isometric architectural SVG blueprint
 * (Top Plan, Front Elevation, Side Elevation, Isometric) for human audit and paper figures.
 */
export function renderArchitecturalBlueprintSvg(
  entries: readonly VoxelSceneEntry[],
  title = "ChiselBench Artifact",
): string {
  const width = 760;
  const height = 560;
  const safeTitle = escapeXml(title);
  const solid = entries.filter((e) => e.type !== "minecraft:air");
  const bbox = computeBoundingBox(solid);
  if (!bbox || solid.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#020617"/>
  <text x="24" y="36" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="14">${safeTitle} (empty scene)</text>
</svg>\n`;
  }

  const topMap = new Map<string, Cell>();
  const frontMap = new Map<string, Cell>();
  const sideMap = new Map<string, Cell>();

  const sizeX = bbox.max[0] - bbox.min[0] + 1;
  const sizeY = bbox.max[1] - bbox.min[1] + 1;
  const sizeZ = bbox.max[2] - bbox.min[2] + 1;

  for (const e of solid) {
    const color = blockColor(e.type);
    const topKey = `${e.x},${e.z}`;
    const prevTop = topMap.get(topKey);
    if (!prevTop || e.y >= prevTop.depth) topMap.set(topKey, { depth: e.y, color });

    const frontKey = `${e.x},${e.y}`;
    const prevFront = frontMap.get(frontKey);
    if (!prevFront || e.z >= prevFront.depth) frontMap.set(frontKey, { depth: e.z, color });

    const sideKey = `${e.z},${e.y}`;
    const prevSide = sideMap.get(sideKey);
    if (!prevSide || e.x >= prevSide.depth) sideMap.set(sideKey, { depth: e.x, color });
  }

  const panelW = 356;
  const panelH = 240;

  const p1 = renderProjectionPanel({
    title: `Top Plan (XZ, ${sizeX}x${sizeZ})`,
    originX: 16,
    originY: 48,
    panelW,
    panelH,
    cells: topMap,
    minU: bbox.min[0],
    maxU: bbox.max[0],
    minV: bbox.min[2],
    maxV: bbox.max[2],
    invertV: false,
  });

  const p2 = renderIsometricPanel({
    title: `Isometric Preview (${solid.length} voxels)`,
    originX: 388,
    originY: 48,
    panelW,
    panelH,
    entries: solid,
    min: bbox.min,
  });

  const p3 = renderProjectionPanel({
    title: `Front Elevation (XY, H=${sizeY})`,
    originX: 16,
    originY: 304,
    panelW,
    panelH,
    cells: frontMap,
    minU: bbox.min[0],
    maxU: bbox.max[0],
    minV: bbox.min[1],
    maxV: bbox.max[1],
    invertV: true,
  });

  const p4 = renderProjectionPanel({
    title: `Side Elevation (ZY, H=${sizeY})`,
    originX: 388,
    originY: 304,
    panelW,
    panelH,
    cells: sideMap,
    minU: bbox.min[2],
    maxU: bbox.max[2],
    minV: bbox.min[1],
    maxV: bbox.max[1],
    invertV: true,
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#020617"/>
  <text x="18" y="30" fill="#f8fafc" font-family="ui-monospace, monospace" font-size="14" font-weight="700">${safeTitle} — ${solid.length} voxels (${sizeX}x${sizeY}x${sizeZ})</text>
  ${p1}
  ${p2}
  ${p3}
  ${p4}
</svg>\n`;
}
