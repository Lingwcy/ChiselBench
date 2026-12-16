import type { BlockState, BoundingBox, VoxelSceneEntry } from "../../shared/voxel.ts";
import { defaultMaterialRegistry, MaterialRegistry } from "../materials.ts";
import {
  NBT_TAG_COMPOUND,
  NBT_TAG_STRING,
  decodeNbt,
  encodeNbt,
  getCompound,
  getList,
  getLongArray,
  getNumber,
  getString,
  nbt,
  type NbtCompoundTag,
  type NbtTag,
} from "./nbt.ts";
import {
  decodeSpongeSchem,
  formatBlockStateString,
  parseBlockStateString,
  type BlueprintMetadata,
  type DecodedBlueprint,
} from "./schem.ts";

const MC_1_21_DATA_VERSION = 3953;
const LITEMATICA_VERSION = 7;

export type LitematicExportOptions = BlueprintMetadata & {
  /** Group scene entries by top-level module / element name into distinct Litematica sub-regions (default true). */
  readonly splitRegionsByElement?: boolean;
};

/**
 * Pack 3D palette indices into Litematica's tightly-spanning 64-bit `BigInt64Array`
 * (`bitsPerEntry = max(2, ceil(log2(paletteLength)))`, `longCount = ceil(volume * bits / 64)`).
 */
export function packLitematicaBitArray(indices: Uint32Array, paletteLength: number): BigInt64Array {
  const nbits = Math.max(2, Math.ceil(Math.log2(Math.max(2, paletteLength))));
  const totalBits = indices.length * nbits;
  const longCount = Math.ceil(totalBits / 64);
  const words = new BigUint64Array(longCount);
  const mask = (1n << BigInt(nbits)) - 1n;

  for (let i = 0; i < indices.length; i++) {
    const val = BigInt(indices[i]!) & mask;
    const bitIndex = i * nbits;
    const wordIdx = Math.floor(bitIndex / 64);
    const bitOffset = BigInt(bitIndex % 64);

    words[wordIdx] = words[wordIdx]! | (val << bitOffset);
    const spill = Number(bitOffset) + nbits - 64;
    if (spill > 0 && wordIdx + 1 < longCount) {
      words[wordIdx + 1] = words[wordIdx + 1]! | (val >> (BigInt(nbits) - BigInt(spill)));
    }
  }

  return new BigInt64Array(words.buffer);
}

/**
 * Unpack Litematica `BlockStates` `BigInt64Array` back into palette indices.
 * Automatically handles both Litematica's canonical tightly-spanning bit stream
 * AND non-spanning padded 64-bit word streams exported by some third-party converters.
 */
export function unpackLitematicaBitArray(
  longs: BigInt64Array,
  volume: number,
  paletteLength: number,
): Uint32Array {
  const nbits = Math.max(2, Math.ceil(Math.log2(Math.max(2, paletteLength))));
  const out = new Uint32Array(volume);
  const words = new BigUint64Array(longs.buffer, longs.byteOffset, longs.byteLength / 8);
  const mask = (1n << BigInt(nbits)) - 1n;

  const tightLongCount = Math.ceil((volume * nbits) / 64);
  const perWord = Math.max(1, Math.floor(64 / nbits));
  const paddedLongCount = Math.ceil(volume / perWord);

  const usePadded = longs.length !== tightLongCount && longs.length === paddedLongCount;

  if (usePadded) {
    for (let i = 0; i < volume; i++) {
      const wordIdx = Math.floor(i / perWord);
      const bitOffset = BigInt((i % perWord) * nbits);
      if (wordIdx >= words.length) break;
      out[i] = Number((words[wordIdx]! >> bitOffset) & mask);
    }
    return out;
  }

  for (let i = 0; i < volume; i++) {
    const bitIndex = i * nbits;
    const wordIdx = Math.floor(bitIndex / 64);
    const bitOffset = BigInt(bitIndex % 64);
    if (wordIdx >= words.length) break;

    let val = (words[wordIdx]! >> bitOffset) & mask;
    const spill = Number(bitOffset) + nbits - 64;
    if (spill > 0 && wordIdx + 1 < words.length) {
      const highBits = words[wordIdx + 1]! << (BigInt(nbits) - BigInt(spill));
      val = (val | highBits) & mask;
    }
    out[i] = Number(val);
  }
  return out;
}

function encodePaletteEntry(stateString: string): NbtCompoundTag {
  const openIdx = stateString.indexOf("[");
  const closeIdx = stateString.lastIndexOf("]");
  if (openIdx < 0 || closeIdx <= openIdx) {
    return nbt.compound({ Name: nbt.string(stateString) });
  }
  const name = stateString.slice(0, openIdx);
  const body = stateString.slice(openIdx + 1, closeIdx);
  const props: Record<string, NbtTag> = {};
  for (const pair of body.split(",")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq).trim();
    const v = pair.slice(eq + 1).trim();
    if (k && v) props[k] = nbt.string(v);
  }
  return Object.keys(props).length > 0
    ? nbt.compound({ Name: nbt.string(name), Properties: nbt.compound(props) })
    : nbt.compound({ Name: nbt.string(name) });
}

function decodePaletteEntry(
  entryCompound: Readonly<Record<string, NbtTag>>,
  registry: MaterialRegistry,
): { type: string; state?: BlockState } | null {
  const name = getString(entryCompound, "Name");
  if (!name) return null;
  const props = getCompound(entryCompound, "Properties");
  if (!props) {
    return parseBlockStateString(name, registry);
  }
  const pairs: string[] = [];
  for (const [k, vTag] of Object.entries(props)) {
    if (vTag.type === NBT_TAG_STRING) {
      pairs.push(`${k}=${vTag.value}`);
    }
  }
  const combined = pairs.length > 0 ? `${name}[${pairs.join(",")}]` : name;
  return parseBlockStateString(combined, registry);
}

function topLevelRegionGroup(element: string | undefined): string {
  if (!element || !element.trim()) return "Main";
  const slashIdx = element.indexOf("/");
  return slashIdx > 0 ? element.slice(0, slashIdx) : element.trim();
}

/**
 * Encode Chisel scene entries into a native Gzipped Litematica (`.litematic`) blueprint,
 * mapping Chisel modules / top-level elements into named Litematica `Regions`.
 */
export function encodeLitematic(
  entries: readonly VoxelSceneEntry[],
  options: LitematicExportOptions = {},
): Uint8Array {
  const nonAir = entries.filter((e) => e.type !== "minecraft:air");
  let wMinX = 0;
  let wMinY = 0;
  let wMinZ = 0;
  let wMaxX = 0;
  let wMaxY = 0;
  let wMaxZ = 0;

  if (nonAir.length > 0) {
    wMinX = Infinity;
    wMinY = Infinity;
    wMinZ = Infinity;
    wMaxX = -Infinity;
    wMaxY = -Infinity;
    wMaxZ = -Infinity;
    for (const e of nonAir) {
      const x = Math.floor(e.x);
      const y = Math.floor(e.y);
      const z = Math.floor(e.z);
      if (x < wMinX) wMinX = x;
      if (y < wMinY) wMinY = y;
      if (z < wMinZ) wMinZ = z;
      if (x > wMaxX) wMaxX = x;
      if (y > wMaxY) wMaxY = y;
      if (z > wMaxZ) wMaxZ = z;
    }
  }

  const splitByElement = options.splitRegionsByElement !== false;
  const grouped = new Map<string, VoxelSceneEntry[]>();

  if (nonAir.length === 0) {
    grouped.set("Main", []);
  } else if (!splitByElement) {
    grouped.set(options.name ?? "Main", nonAir);
  } else {
    for (const e of nonAir) {
      const rName = topLevelRegionGroup(e.element);
      let bucket = grouped.get(rName);
      if (!bucket) {
        bucket = [];
        grouped.set(rName, bucket);
      }
      bucket.push(e);
    }
    // Cap region split at 24 regions; if too fragmented, merge into single Main region
    if (grouped.size > 24) {
      grouped.clear();
      grouped.set(options.name ?? "Main", nonAir);
    }
  }

  const regionsCompound: Record<string, NbtTag> = {};
  let totalVolume = 0;

  for (const [regionName, rEntries] of grouped.entries()) {
    let rMinX = wMinX;
    let rMinY = wMinY;
    let rMinZ = wMinZ;
    let rMaxX = wMinX;
    let rMaxY = wMinY;
    let rMaxZ = wMinZ;

    if (rEntries.length > 0) {
      rMinX = Infinity;
      rMinY = Infinity;
      rMinZ = Infinity;
      rMaxX = -Infinity;
      rMaxY = -Infinity;
      rMaxZ = -Infinity;
      for (const e of rEntries) {
        const x = Math.floor(e.x);
        const y = Math.floor(e.y);
        const z = Math.floor(e.z);
        if (x < rMinX) rMinX = x;
        if (y < rMinY) rMinY = y;
        if (z < rMinZ) rMinZ = z;
        if (x > rMaxX) rMaxX = x;
        if (y > rMaxY) rMaxY = y;
        if (z > rMaxZ) rMaxZ = z;
      }
    }

    const sx = Math.max(1, rMaxX - rMinX + 1);
    const sy = Math.max(1, rMaxY - rMinY + 1);
    const sz = Math.max(1, rMaxZ - rMinZ + 1);
    const volume = sx * sy * sz;
    totalVolume += volume;

    const paletteList: string[] = ["minecraft:air"];
    const paletteMap = new Map<string, number>([["minecraft:air", 0]]);
    const indices = new Uint32Array(volume);

    for (const e of rEntries) {
      const lx = Math.floor(e.x) - rMinX;
      const ly = Math.floor(e.y) - rMinY;
      const lz = Math.floor(e.z) - rMinZ;
      const flatIdx = (ly * sz + lz) * sx + lx;
      const stateStr = formatBlockStateString(e.type, e.state);
      let pIdx = paletteMap.get(stateStr);
      if (pIdx === undefined) {
        pIdx = paletteList.length;
        paletteList.push(stateStr);
        paletteMap.set(stateStr, pIdx);
      }
      indices[flatIdx] = pIdx;
    }

    const paletteTags = paletteList.map(encodePaletteEntry);
    const packedLongs = packLitematicaBitArray(indices, paletteList.length);

    regionsCompound[regionName] = nbt.compound({
      Position: nbt.compound({
        x: nbt.int(rMinX - wMinX),
        y: nbt.int(rMinY - wMinY),
        z: nbt.int(rMinZ - wMinZ),
      }),
      Size: nbt.compound({
        x: nbt.int(sx),
        y: nbt.int(sy),
        z: nbt.int(sz),
      }),
      BlockStatePalette: nbt.list(NBT_TAG_COMPOUND, paletteTags),
      BlockStates: nbt.longArray(packedLongs),
      TileEntities: nbt.list(NBT_TAG_COMPOUND, []),
      Entities: nbt.list(NBT_TAG_COMPOUND, []),
      PendingBlockTicks: nbt.list(NBT_TAG_COMPOUND, []),
      PendingFluidTicks: nbt.list(NBT_TAG_COMPOUND, []),
    });
  }

  const now = BigInt(Date.now());
  const encSizeX = nonAir.length > 0 ? wMaxX - wMinX + 1 : 1;
  const encSizeY = nonAir.length > 0 ? wMaxY - wMinY + 1 : 1;
  const encSizeZ = nonAir.length > 0 ? wMaxZ - wMinZ + 1 : 1;

  const root = nbt.compound({
    MinecraftDataVersion: nbt.int(options.dataVersion ?? MC_1_21_DATA_VERSION),
    Version: nbt.int(LITEMATICA_VERSION),
    SubVersion: nbt.int(1),
    Metadata: nbt.compound({
      Name: nbt.string(options.name ?? "Chisel Blueprint"),
      Author: nbt.string(options.author ?? "Chisel"),
      Description: nbt.string(options.description ?? "Generated by Chisel v2"),
      RegionCount: nbt.int(grouped.size),
      TotalBlocks: nbt.int(nonAir.length),
      TotalVolume: nbt.int(totalVolume),
      TimeCreated: nbt.long(now),
      TimeModified: nbt.long(now),
      EnclosingSize: nbt.compound({
        x: nbt.int(encSizeX),
        y: nbt.int(encSizeY),
        z: nbt.int(encSizeZ),
      }),
    }),
    Regions: nbt.compound(regionsCompound),
  });

  return encodeNbt({ name: "", root }, true);
}

/**
 * Decode a Litematica (`.litematic`) file into Chisel scene entries, supporting
 * multi-region blueprints, negative Litematica region `Size` vectors, and full `BlockState` properties.
 */
export function decodeLitematic(
  bytes: Uint8Array,
  options: { readonly registry?: MaterialRegistry } = {},
): DecodedBlueprint {
  const registry = options.registry ?? defaultMaterialRegistry;
  const doc = decodeNbt(bytes);
  const top = doc.root.value;

  const metadata = getCompound(top, "Metadata");
  const name = (metadata && getString(metadata, "Name")) || "Litematica Blueprint";
  const author = metadata ? getString(metadata, "Author") : undefined;
  const description = metadata ? getString(metadata, "Description") : undefined;

  const regions = getCompound(top, "Regions");
  if (!regions) {
    throw new Error("Invalid .litematic file: missing `Regions` compound.");
  }

  const entries: VoxelSceneEntry[] = [];
  const regionNames: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const [regionName, regionTag] of Object.entries(regions)) {
    if (regionTag.type !== NBT_TAG_COMPOUND) continue;
    const reg = regionTag.value;
    const posTag = getCompound(reg, "Position");
    const sizeTag = getCompound(reg, "Size");
    const paletteTags = getList(reg, "BlockStatePalette");
    const blockStates = getLongArray(reg, "BlockStates");

    if (!sizeTag || !paletteTags || !blockStates) continue;

    const posX = posTag ? (getNumber(posTag, "x") ?? 0) : 0;
    const posY = posTag ? (getNumber(posTag, "y") ?? 0) : 0;
    const posZ = posTag ? (getNumber(posTag, "z") ?? 0) : 0;

    const rawSx = getNumber(sizeTag, "x") ?? 0;
    const rawSy = getNumber(sizeTag, "y") ?? 0;
    const rawSz = getNumber(sizeTag, "z") ?? 0;
    if (rawSx === 0 || rawSy === 0 || rawSz === 0) continue;

    const absSx = Math.abs(rawSx);
    const absSy = Math.abs(rawSy);
    const absSz = Math.abs(rawSz);
    // Litematica PositionUtils.getMinCorner: negative Size shifts min corner by (size + 1)
    const minCornerX = rawSx < 0 ? posX + rawSx + 1 : posX;
    const minCornerY = rawSy < 0 ? posY + rawSy + 1 : posY;
    const minCornerZ = rawSz < 0 ? posZ + rawSz + 1 : posZ;

    const parsedPalette: Array<{ type: string; state?: BlockState } | null> = paletteTags.map(
      (item) => (item.type === NBT_TAG_COMPOUND ? decodePaletteEntry(item.value, registry) : null),
    );

    const volume = absSx * absSy * absSz;
    const indices = unpackLitematicaBitArray(blockStates, volume, parsedPalette.length);
    const cleanRegionElement = regionName.trim() || "Main";
    regionNames.push(cleanRegionElement);

    for (let y = 0; y < absSy; y++) {
      for (let z = 0; z < absSz; z++) {
        const rowBase = (y * absSz + z) * absSx;
        for (let x = 0; x < absSx; x++) {
          const pIdx = indices[rowBase + x]!;
          const parsed = parsedPalette[pIdx];
          if (!parsed) continue;

          const wx = minCornerX + x;
          const wy = minCornerY + y;
          const wz = minCornerZ + z;
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wz < minZ) minZ = wz;
          if (wx > maxX) maxX = wx;
          if (wy > maxY) maxY = wy;
          if (wz > maxZ) maxZ = wz;

          entries.push(
            parsed.state
              ? {
                  x: wx,
                  y: wy,
                  z: wz,
                  type: parsed.type,
                  element: cleanRegionElement,
                  state: parsed.state,
                }
              : { x: wx, y: wy, z: wz, type: parsed.type, element: cleanRegionElement },
          );
        }
      }
    }
  }

  // Normalize imported blueprint so its base sits cleanly near (0, 0, 0) if negative corners exist
  if (entries.length > 0 && (minX < 0 || minY < 0 || minZ < 0)) {
    const shiftX = -minX;
    const shiftY = -minY;
    const shiftZ = -minZ;
    for (const e of entries) {
      e.x += shiftX;
      e.y += shiftY;
      e.z += shiftZ;
    }
    maxX += shiftX;
    maxY += shiftY;
    maxZ += shiftZ;
    minX = 0;
    minY = 0;
    minZ = 0;
  }

  const bbox: BoundingBox =
    entries.length === 0
      ? { min: [0, 0, 0], max: [0, 0, 0] }
      : { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };

  const size: readonly [number, number, number] =
    entries.length === 0
      ? [1, 1, 1]
      : [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1];

  return {
    format: "litematic",
    name,
    ...(author ? { author } : {}),
    ...(description ? { description } : {}),
    size,
    bbox,
    entries,
    regionNames,
  };
}

/**
 * Auto-detect `.litematic` vs `.schem` from file path extension or NBT root structure and decode.
 */
export function decodeMinecraftBlueprint(
  bytes: Uint8Array,
  fileHint?: string,
  registry: MaterialRegistry = defaultMaterialRegistry,
): DecodedBlueprint {
  const lower = (fileHint ?? "").toLowerCase();
  if (lower.endsWith(".litematic")) {
    return decodeLitematic(bytes, { registry });
  }
  if (lower.endsWith(".schem") || lower.endsWith(".schematic")) {
    return decodeSpongeSchem(bytes, { registry });
  }
  // Inspect NBT structure directly
  const doc = decodeNbt(bytes);
  if ("Regions" in doc.root.value && "MinecraftDataVersion" in doc.root.value) {
    return decodeLitematic(bytes, { registry });
  }
  return decodeSpongeSchem(bytes, { registry });
}
