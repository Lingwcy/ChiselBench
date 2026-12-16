import zlib from "node:zlib";
import type { VoxelSceneEntry } from "../engine/shared/voxel.ts";
import { bareBlockId, computeBoundingBox } from "../evaluators/functional-features.ts";

type Rgb = readonly [number, number, number];

function blockRgb(type: string): Rgb {
  const b = bareBlockId(type);
  if (b.includes("water")) return [59, 130, 246];
  if (b.includes("glass")) return [147, 197, 253];
  if (b.includes("lantern") || b.includes("torch") || b.includes("glow") || b.includes("campfire")) {
    return [245, 158, 11];
  }
  if (b.includes("cherry") || b.includes("pink")) return [244, 114, 182];
  if (b.includes("amethyst") || b.includes("purple")) return [168, 85, 247];
  if (b.includes("prismarine") || b.includes("oxidized") || b.includes("copper")) return [13, 148, 136];
  if (b.includes("leaves") || b.includes("grass") || b.includes("moss")) return [34, 197, 94];
  if (b.includes("red") || (b.includes("brick") && !b.includes("stone") && !b.includes("deepslate"))) {
    return [220, 38, 38];
  }
  if (b.includes("dark_oak") || b.includes("spruce")) return [120, 53, 15];
  if (b.includes("oak") || b.includes("birch") || b.includes("planks") || b.includes("bookshelf")) {
    return [180, 83, 9];
  }
  if (b.includes("deepslate") || b.includes("blackstone") || b.includes("obsidian")) return [51, 65, 85];
  if (b.includes("quartz") || b.includes("white") || b.includes("snow")) return [226, 232, 240];
  if (b.includes("stone") || b.includes("andesite") || b.includes("cobble")) return [148, 163, 184];
  return [100, 116, 139];
}

function shadeRgb(rgb: Rgb, factor: number): Rgb {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor))),
  ];
}

// Precomputed IEEE 802.3 CRC32 table for valid PNG chunk checksums
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

function encodeRgbPng(width: number, height: number, pixels: Uint8Array): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // Filter type 0 (None)
    raw.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function fillRect(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: Rgb,
): void {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(imgW, Math.ceil(x0 + w));
  const ey = Math.min(imgH, Math.ceil(y0 + h));
  for (let y = sy; y < ey; y++) {
    let off = (y * imgW + sx) * 3;
    for (let x = sx; x < ex; x++) {
      pixels[off++] = rgb[0];
      pixels[off++] = rgb[1];
      pixels[off++] = rgb[2];
    }
  }
}

type DepthCell = { readonly depth: number; readonly rgb: Rgb };

function drawOrthoPanel(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  ox: number,
  oy: number,
  pw: number,
  ph: number,
  cells: ReadonlyMap<string, DepthCell>,
  minU: number,
  maxU: number,
  minV: number,
  maxV: number,
  minDepth: number,
  maxDepth: number,
  invertV: boolean,
): void {
  fillRect(pixels, imgW, imgH, ox, oy, pw, ph, [15, 23, 42]);
  const spanU = Math.max(1, maxU - minU + 1);
  const spanV = Math.max(1, maxV - minV + 1);
  const pad = 12;
  const cell = Math.max(1, Math.min(10, Math.floor(Math.min((pw - pad * 2) / spanU, (ph - pad * 2) / spanV))));
  const startX = ox + Math.floor((pw - spanU * cell) / 2);
  const startY = oy + Math.floor((ph - spanV * cell) / 2);
  const depthSpan = Math.max(1, maxDepth - minDepth);

  for (const [key, c] of cells) {
    const [uStr, vStr] = key.split(",");
    const u = Number(uStr);
    const v = Number(vStr);
    const px = startX + (u - minU) * cell;
    const py = invertV ? startY + (maxV - v) * cell : startY + (v - minV) * cell;
    // Depth-based shading so closer/higher surfaces pop visually for VLMs
    const t = (c.depth - minDepth) / depthSpan;
    const shaded = shadeRgb(c.rgb, 0.72 + 0.38 * t);
    fillRect(pixels, imgW, imgH, px, py, Math.max(1, cell - (cell >= 4 ? 1 : 0)), Math.max(1, cell - (cell >= 4 ? 1 : 0)), shaded);
  }
}

function drawIsoPanel(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  ox: number,
  oy: number,
  pw: number,
  ph: number,
  entries: readonly VoxelSceneEntry[],
  min: readonly [number, number, number],
  maxY: number,
): void {
  fillRect(pixels, imgW, imgH, ox, oy, pw, ph, [15, 23, 42]);
  if (entries.length === 0) return;

  const sorted = [...entries].sort((a, b) => a.x + a.z - (b.x + b.z) || a.y - b.y);
  const ySpan = Math.max(1, maxY - min[1]);
  const proj = sorted.map((e) => {
    const rx = e.x - min[0];
    const ry = e.y - min[1];
    const rz = e.z - min[2];
    return {
      ix: (rx - rz) * 0.866,
      iy: (rx + rz) * 0.5 - ry,
      rgb: shadeRgb(blockRgb(e.type), 0.75 + 0.35 * (ry / ySpan)),
    };
  });

  let minIx = Infinity;
  let maxIx = -Infinity;
  let minIy = Infinity;
  let maxIy = -Infinity;
  for (const p of proj) {
    if (p.ix < minIx) minIx = p.ix;
    if (p.ix > maxIx) maxIx = p.ix;
    if (p.iy < minIy) minIy = p.iy;
    if (p.iy > maxIy) maxIy = p.iy;
  }

  const spanX = Math.max(1, maxIx - minIx + 2);
  const spanY = Math.max(1, maxIy - minIy + 2);
  const scale = Math.max(1.5, Math.min(8, Math.min((pw - 24) / spanX, (ph - 24) / spanY)));
  const offX = ox + (pw - spanX * scale) / 2 - (minIx - 1) * scale;
  const offY = oy + (ph - spanY * scale) / 2 - (minIy - 1) * scale;
  const sz = Math.max(2, Math.ceil(scale * 1.15));

  for (const p of proj) {
    fillRect(pixels, imgW, imgH, offX + p.ix * scale - sz / 2, offY + p.iy * scale - sz / 2, sz, sz, p.rgb);
  }
}

/**
 * Renders a zero-dependency 4-panel multi-view PNG (Top Plan, Isometric 3D, Front Elevation,
 * Side Elevation) directly in pure Node using `node:zlib` — natively consumable by all
 * OpenAI-compatible Vision-Language Models (GPT-4o, Gemini, Claude, Qwen-VL).
 */
export function renderMultiViewPng(entries: readonly VoxelSceneEntry[]): Buffer {
  const width = 512;
  const height = 384;
  const pixels = new Uint8Array(width * height * 3);
  fillRect(pixels, width, height, 0, 0, width, height, [2, 6, 23]);

  const solid = entries.filter((e) => e.type !== "minecraft:air");
  const bbox = computeBoundingBox(solid);
  if (!bbox || solid.length === 0) {
    return encodeRgbPng(width, height, pixels);
  }

  const topMap = new Map<string, DepthCell>();
  const frontMap = new Map<string, DepthCell>();
  const sideMap = new Map<string, DepthCell>();

  for (const e of solid) {
    const rgb = blockRgb(e.type);
    const tk = `${e.x},${e.z}`;
    const pt = topMap.get(tk);
    if (!pt || e.y >= pt.depth) topMap.set(tk, { depth: e.y, rgb });

    const fk = `${e.x},${e.y}`;
    const pf = frontMap.get(fk);
    if (!pf || e.z >= pf.depth) frontMap.set(fk, { depth: e.z, rgb });

    const sk = `${e.z},${e.y}`;
    const ps = sideMap.get(sk);
    if (!ps || e.x >= ps.depth) sideMap.set(sk, { depth: e.x, rgb });
  }

  const pw = 244;
  const ph = 180;
  // Top-left: Top Plan (XZ)
  drawOrthoPanel(pixels, width, height, 8, 8, pw, ph, topMap, bbox.min[0], bbox.max[0], bbox.min[2], bbox.max[2], bbox.min[1], bbox.max[1], false);
  // Top-right: Isometric 3D
  drawIsoPanel(pixels, width, height, 260, 8, pw, ph, solid, bbox.min, bbox.max[1]);
  // Bottom-left: Front Elevation (XY)
  drawOrthoPanel(pixels, width, height, 8, 196, pw, ph, frontMap, bbox.min[0], bbox.max[0], bbox.min[1], bbox.max[1], bbox.min[2], bbox.max[2], true);
  // Bottom-right: Side Elevation (ZY)
  drawOrthoPanel(pixels, width, height, 260, 196, pw, ph, sideMap, bbox.min[2], bbox.max[2], bbox.min[1], bbox.max[1], bbox.min[0], bbox.max[0], true);

  return encodeRgbPng(width, height, pixels);
}
