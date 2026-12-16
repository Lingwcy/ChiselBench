import type { BlockState, BoundingBox, VoxelSceneEntry } from "../../shared/voxel.ts";
import { extractInlineBlockState } from "../api/core.ts";
import { defaultMaterialRegistry, MaterialRegistry } from "../materials.ts";
import {
  NBT_TAG_INT,
  decodeNbt,
  encodeNbt,
  getByteArray,
  getCompound,
  getIntArray,
  getNumber,
  getString,
  nbt,
  type NbtTag,
} from "./nbt.ts";

export type BlueprintFormat = "schem" | "litematic";

export type BlueprintMetadata = {
  readonly name?: string;
  readonly author?: string;
  readonly description?: string;
  readonly dataVersion?: number;
};

export type DecodedBlueprint = {
  readonly format: BlueprintFormat;
  readonly name: string;
  readonly author?: string;
  readonly description?: string;
  readonly size: readonly [number, number, number];
  readonly bbox: BoundingBox;
  readonly entries: VoxelSceneEntry[];
  readonly regionNames: string[];
};

const MC_1_21_DATA_VERSION = 3953;

export function formatBlockStateString(type: string, state?: BlockState): string {
  const norm = MaterialRegistry.normalize(type) || "minecraft:stone";
  if (!state) return norm;

  const props: string[] = [];
  if (state.facing) props.push(`facing=${state.facing}`);
  if (state.half) {
    // Vanilla slabs use `type=top|bottom`, stairs & doors use `half=top|bottom|upper|lower`
    if (norm.endsWith("_slab")) {
      props.push(`type=${state.half}`);
    } else if (norm.endsWith("_door") && !norm.includes("trapdoor")) {
      props.push(`half=${state.half === "top" ? "upper" : "lower"}`);
    } else {
      props.push(`half=${state.half}`);
    }
  }
  if (state.shape) props.push(`shape=${state.shape}`);
  if (state.axis) props.push(`axis=${state.axis}`);
  if (state.hinge) props.push(`hinge=${state.hinge}`);
  if (state.open !== undefined) props.push(`open=${state.open ? "true" : "false"}`);
  if (state.powered !== undefined) {
    const key = norm.includes("campfire") || norm.includes("candle") || norm.includes("furnace") ? "lit" : "powered";
    props.push(`${key}=${state.powered ? "true" : "false"}`);
  }
  if (state.waterlogged !== undefined) {
    props.push(`waterlogged=${state.waterlogged ? "true" : "false"}`);
  }

  return props.length > 0 ? `${norm}[${props.join(",")}]` : norm;
}

export function parseBlockStateString(
  rawStateString: string,
  registry: MaterialRegistry = defaultMaterialRegistry,
): { type: string; state?: BlockState } | null {
  const trimmed = rawStateString.trim();
  if (!trimmed) return null;
  const state = extractInlineBlockState(trimmed);
  let normalized = MaterialRegistry.normalize(trimmed);
  if (
    normalized === "minecraft:air" ||
    normalized === "minecraft:cave_air" ||
    normalized === "minecraft:void_air" ||
    normalized === "minecraft:structure_void"
  ) {
    return null;
  }
  if (!registry.isValid(normalized)) {
    const similar = registry.suggestSimilar(normalized);
    if (similar.length > 0) {
      normalized = similar[0]!;
    }
  }
  return state && Object.keys(state).length > 0
    ? { type: normalized, state }
    : { type: normalized };
}

function encodeVarIntArray(values: Uint32Array): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < values.length; i++) {
    let v = values[i]! >>> 0;
    while ((v & ~0x7f) !== 0) {
      bytes.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    bytes.push(v & 0x7f);
  }
  return Uint8Array.from(bytes);
}

function decodeVarIntArray(bytes: Uint8Array, expectedCount: number): Uint32Array {
  const out = new Uint32Array(expectedCount);
  let ptr = 0;
  let idx = 0;
  while (ptr < bytes.length && idx < expectedCount) {
    let value = 0;
    let shift = 0;
    while (true) {
      if (ptr >= bytes.length) {
        throw new Error("Truncated VarInt stream in Sponge Schematic BlockData.");
      }
      const b = bytes[ptr++]!;
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 28) {
        throw new Error("Malformed VarInt (> 5 bytes) in Sponge Schematic BlockData.");
      }
    }
    out[idx++] = value >>> 0;
  }
  return out;
}

/**
 * Encode Chisel scene entries into a Gzipped Sponge Schematic v2 (`.schem`) binary buffer,
 * directly loadable by WorldEdit (`//schem load`), FAWE, Axiom, Amulet, and Litematica.
 */
export function encodeSpongeSchem(
  entries: readonly VoxelSceneEntry[],
  meta: BlueprintMetadata = {},
): Uint8Array {
  const nonAir = entries.filter((e) => e.type !== "minecraft:air");
  let minX = 0;
  let minY = 0;
  let minZ = 0;
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;

  if (nonAir.length > 0) {
    minX = Infinity;
    minY = Infinity;
    minZ = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    maxZ = -Infinity;
    for (const e of nonAir) {
      const x = Math.floor(e.x);
      const y = Math.floor(e.y);
      const z = Math.floor(e.z);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  const width = Math.max(1, maxX - minX + 1);
  const height = Math.max(1, maxY - minY + 1);
  const length = Math.max(1, maxZ - minZ + 1);
  if (width > 32767 || height > 32767 || length > 32767) {
    throw new Error(`Schematic dimensions ${width}x${height}x${length} exceed Sponge Short limit.`);
  }

  const volume = width * height * length;
  const paletteIndexByState = new Map<string, number>([["minecraft:air", 0]]);
  const blockIndices = new Uint32Array(volume);

  // Also preserve element groupings inside Metadata.ChiselElements for lossless round-trips
  const elementNames: string[] = ["default"];
  const elementIdByName = new Map<string, number>([["default", 0]]);
  const elementIndices = new Uint32Array(volume);

  for (const e of nonAir) {
    const lx = Math.floor(e.x) - minX;
    const ly = Math.floor(e.y) - minY;
    const lz = Math.floor(e.z) - minZ;
    const flatIdx = (ly * length + lz) * width + lx;

    const stateStr = formatBlockStateString(e.type, e.state);
    let pIdx = paletteIndexByState.get(stateStr);
    if (pIdx === undefined) {
      pIdx = paletteIndexByState.size;
      paletteIndexByState.set(stateStr, pIdx);
    }
    blockIndices[flatIdx] = pIdx;

    const elName = e.element || "default";
    let elIdx = elementIdByName.get(elName);
    if (elIdx === undefined) {
      elIdx = elementNames.length;
      elementNames.push(elName);
      elementIdByName.set(elName, elIdx);
    }
    elementIndices[flatIdx] = elIdx;
  }

  const paletteCompound: Record<string, NbtTag> = {};
  for (const [stateStr, idx] of paletteIndexByState.entries()) {
    paletteCompound[stateStr] = nbt.int(idx);
  }

  const chiselElPalette: Record<string, NbtTag> = {};
  for (const [elName, idx] of elementIdByName.entries()) {
    chiselElPalette[elName] = nbt.int(idx);
  }

  const metadataCompound: Record<string, NbtTag> = {
    Name: nbt.string(meta.name ?? "Chisel Build"),
    Author: nbt.string(meta.author ?? "Chisel"),
    Date: nbt.long(BigInt(Date.now())),
    WEOffsetX: nbt.int(0),
    WEOffsetY: nbt.int(0),
    WEOffsetZ: nbt.int(0),
    ChiselElementPalette: nbt.compound(chiselElPalette),
    ChiselElementData: nbt.byteArray(encodeVarIntArray(elementIndices)),
  };
  if (meta.description) {
    metadataCompound.Description = nbt.string(meta.description);
  }

  const root = nbt.compound({
    Version: nbt.int(2),
    DataVersion: nbt.int(meta.dataVersion ?? MC_1_21_DATA_VERSION),
    Width: nbt.short(width),
    Height: nbt.short(height),
    Length: nbt.short(length),
    Offset: nbt.intArray([minX, minY, minZ]),
    PaletteMax: nbt.int(paletteIndexByState.size),
    Palette: nbt.compound(paletteCompound),
    BlockData: nbt.byteArray(encodeVarIntArray(blockIndices)),
    Metadata: nbt.compound(metadataCompound),
  });

  return encodeNbt({ name: "Schematic", root }, true);
}

/**
 * Decode a Sponge Schematic v2 or v3 (`.schem`) file into Chisel scene entries,
 * preserving full `BlockState` orientations and WorldEdit/Chisel offsets.
 */
export function decodeSpongeSchem(
  bytes: Uint8Array,
  options: { readonly registry?: MaterialRegistry; readonly defaultElement?: string } = {},
): DecodedBlueprint {
  const registry = options.registry ?? defaultMaterialRegistry;
  const fallbackElement = options.defaultElement ?? "imported";
  const doc = decodeNbt(bytes);

  // Sponge v3 wraps root inside `{ Schematic: { ... } }` when root name is empty
  const topVal = doc.root.value;
  const schem = getCompound(topVal, "Schematic") ?? topVal;

  const width = (getNumber(schem, "Width") ?? 0) & 0xffff;
  const height = (getNumber(schem, "Height") ?? 0) & 0xffff;
  const length = (getNumber(schem, "Length") ?? 0) & 0xffff;
  if (width <= 0 || height <= 0 || length <= 0) {
    throw new Error(`Invalid Sponge Schematic dimensions: ${width}x${height}x${length}.`);
  }

  const offsetArr = getIntArray(schem, "Offset");
  const ox = offsetArr && offsetArr.length >= 3 ? offsetArr[0]! : 0;
  const oy = offsetArr && offsetArr.length >= 3 ? offsetArr[1]! : 0;
  const oz = offsetArr && offsetArr.length >= 3 ? offsetArr[2]! : 0;

  // Sponge v2 has `Palette` + `BlockData` at root; Sponge v3 has `Blocks: { Palette, Data }`
  const blocksContainer = getCompound(schem, "Blocks");
  const paletteTag = blocksContainer
    ? getCompound(blocksContainer, "Palette")
    : getCompound(schem, "Palette");
  const blockDataBytes = blocksContainer
    ? getByteArray(blocksContainer, "Data")
    : getByteArray(schem, "BlockData");

  if (!paletteTag || !blockDataBytes) {
    throw new Error("Sponge Schematic is missing Palette or BlockData.");
  }

  const idToParsed = new Map<number, { type: string; state?: BlockState } | null>();
  for (const [stateStr, idxTag] of Object.entries(paletteTag)) {
    if (idxTag.type === NBT_TAG_INT) {
      idToParsed.set(idxTag.value, parseBlockStateString(stateStr, registry));
    }
  }

  const metadata = getCompound(schem, "Metadata");
  const name = (metadata && getString(metadata, "Name")) || doc.name || "Schematic";
  const author = metadata ? getString(metadata, "Author") : undefined;
  const description = metadata ? getString(metadata, "Description") : undefined;

  const volume = width * height * length;
  const indices = decodeVarIntArray(blockDataBytes, volume);

  // Recover optional Chisel named element tags if present
  let elementById: Map<number, string> | null = null;
  let elementGrid: Uint32Array | null = null;
  if (metadata) {
    const elPal = getCompound(metadata, "ChiselElementPalette");
    const elBytes = getByteArray(metadata, "ChiselElementData");
    if (elPal && elBytes) {
      elementById = new Map<number, string>();
      for (const [elName, tag] of Object.entries(elPal)) {
        if (tag.type === NBT_TAG_INT) elementById.set(tag.value, elName);
      }
      elementGrid = decodeVarIntArray(elBytes, volume);
    }
  }

  const entries: VoxelSceneEntry[] = [];
  const regionNames = new Set<string>();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      const rowBase = (y * length + z) * width;
      for (let x = 0; x < width; x++) {
        const flatIdx = rowBase + x;
        const parsed = idToParsed.get(indices[flatIdx]!);
        if (!parsed) continue;

        const wx = ox + x;
        const wy = oy + y;
        const wz = oz + z;
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wz < minZ) minZ = wz;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
        if (wz > maxZ) maxZ = wz;

        const element =
          elementById && elementGrid
            ? (elementById.get(elementGrid[flatIdx]!) ?? fallbackElement)
            : fallbackElement;
        regionNames.add(element);

        entries.push(
          parsed.state
            ? { x: wx, y: wy, z: wz, type: parsed.type, element, state: parsed.state }
            : { x: wx, y: wy, z: wz, type: parsed.type, element },
        );
      }
    }
  }

  const bbox: BoundingBox =
    entries.length === 0
      ? { min: [ox, oy, oz], max: [ox, oy, oz] }
      : { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };

  return {
    format: "schem",
    name,
    ...(author ? { author } : {}),
    ...(description ? { description } : {}),
    size: [width, height, length],
    bbox,
    entries,
    regionNames: Array.from(regionNames),
  };
}
