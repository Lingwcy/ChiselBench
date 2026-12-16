import type { BlockState, VoxelNode } from "../../shared/voxel.ts";
import { MaterialRegistry } from "../materials.ts";
import {
  clamp,
  coherentNoise3D,
  fbm3D,
  parseBoundsInput,
  resolveSubBlockFamily,
  type BoundsInput,
} from "./math3d.ts";

export interface VoxelKernelHost {
  readonly maxRange: number;
  readonly maxVoxels: number;
  getOffset(): { x: number; y: number; z: number };
  getCurrentElement(): string;
  setElementName(name: string): void;
  isValidMaterial(id: string): boolean;
  validateMaterial(id: string): string;
  placeWorld(
    wx: number,
    wy: number,
    wz: number,
    normalizedType: string,
    state?: BlockState,
    elementName?: string,
  ): void;
  getWorldVoxel(wx: number, wy: number, wz: number): VoxelNode | undefined;
  getWorldVoxelElement(wx: number, wy: number, wz: number): string | undefined;
  getAllWorldVoxels(): Iterable<VoxelNode>;
  getVoxelCount(): number;
}

export type MaterialRampOptions = {
  readonly aoWeight?: number;
  readonly heightWeight?: number;
  readonly noiseWeight?: number;
  readonly noiseScale?: number;
  readonly seed?: number;
  readonly minSmoothness?: number;
};

export type MaterialRampSampleInput = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly ao?: number;
  readonly heightNorm?: number;
};

export type MaterialRamp = {
  readonly kind: "material_ramp";
  readonly materials: readonly string[];
  readonly options: Required<MaterialRampOptions>;
  sample(input: MaterialRampSampleInput): string;
};

export function isMaterialRamp(value: unknown): value is MaterialRamp {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "material_ramp" &&
    Array.isArray((value as { materials?: unknown }).materials)
  );
}

export const PRESET_RAMPS: Readonly<Record<string, readonly string[]>> = {
  stone_weathered: [
    "mossy_cobblestone",
    "mossy_stone_bricks",
    "cracked_stone_bricks",
    "stone_bricks",
    "andesite",
  ],
  stone_clean: [
    "andesite",
    "stone",
    "stone_bricks",
    "polished_andesite",
    "smooth_stone",
  ],
  deepslate_ancient: [
    "deepslate_tiles",
    "cracked_deepslate_bricks",
    "deepslate_bricks",
    "polished_deepslate",
    "tuff_bricks",
  ],
  blackstone_gothic: [
    "blackstone",
    "cracked_polished_blackstone_bricks",
    "polished_blackstone_bricks",
    "polished_blackstone",
    "deepslate_bricks",
  ],
  jade_dragon: [
    "dark_prismarine",
    "weathered_cut_copper",
    "prismarine_bricks",
    "prismarine",
    "oxidized_cut_copper",
  ],
  warm_sandstone: [
    "sandstone",
    "cut_sandstone",
    "smooth_sandstone",
    "birch_planks",
    "bone_block",
  ],
  red_brick_aged: [
    "mud_bricks",
    "granite",
    "bricks",
    "polished_granite",
    "terracotta",
  ],
  white_modern: [
    "light_gray_concrete",
    "calcite",
    "quartz_bricks",
    "smooth_quartz",
    "white_concrete",
  ],
  dark_timber: [
    "dark_oak_planks",
    "spruce_planks",
    "stripped_spruce_log",
    "stripped_oak_log",
    "oak_planks",
  ],
  copper_patina: [
    "copper_block",
    "exposed_cut_copper",
    "weathered_cut_copper",
    "oxidized_cut_copper",
    "prismarine",
  ],
  terracotta_cliff: [
    "brown_terracotta",
    "terracotta",
    "orange_terracotta",
    "red_sandstone",
    "smooth_red_sandstone",
  ],
  mossy_ruins: [
    "moss_block",
    "mossy_cobblestone",
    "mossy_stone_bricks",
    "cracked_stone_bricks",
    "stone_bricks",
  ],
};

const NOISY_TEXTURE_SUBSTRINGS = [
  "glazed_terracotta",
  "netherrack",
  "cobweb",
  "sponge",
  "tnt",
  "bookshelf",
  "crafting_table",
  "furnace",
  "observer",
  "dispenser",
  "dropper",
  "gilded_blackstone",
  "crying_obsidian",
  "bedrock",
  "melon",
  "pumpkin",
] as const;

export function getBlockTextureSmoothness(blockId: string): number {
  const bare = blockId.startsWith("minecraft:") ? blockId.slice(10) : blockId;
  for (const noisy of NOISY_TEXTURE_SUBSTRINGS) {
    if (bare.includes(noisy)) return 0.18;
  }
  if (bare.includes("concrete") || bare.includes("smooth_") || bare.includes("terracotta")) {
    return 0.96;
  }
  if (bare.includes("polished_") || bare.includes("quartz") || bare.includes("wool")) {
    return 0.88;
  }
  if (bare.includes("planks") || bare.includes("stripped_") || bare.includes("cut_")) {
    return 0.82;
  }
  if (bare.includes("bricks") || bare.includes("tiles") || bare.includes("prismarine")) {
    return 0.74;
  }
  if (bare.includes("cobble") || bare.includes("mossy") || bare.includes("gravel")) {
    return 0.52;
  }
  return 0.68;
}

const EMISSIVE_LIGHT_LEVELS: Readonly<Record<string, number>> = {
  "minecraft:glowstone": 15,
  "minecraft:sea_lantern": 15,
  "minecraft:shroomlight": 15,
  "minecraft:lantern": 15,
  "minecraft:soul_lantern": 10,
  "minecraft:copper_lantern": 15,
  "minecraft:exposed_copper_lantern": 12,
  "minecraft:weathered_copper_lantern": 8,
  "minecraft:oxidized_copper_lantern": 4,
  "minecraft:copper_bulb": 15,
  "minecraft:exposed_copper_bulb": 12,
  "minecraft:weathered_copper_bulb": 8,
  "minecraft:oxidized_copper_bulb": 4,
  "minecraft:ochre_froglight": 15,
  "minecraft:verdant_froglight": 15,
  "minecraft:pearlescent_froglight": 15,
  "minecraft:beacon": 15,
  "minecraft:conduit": 15,
  "minecraft:jack_o_lantern": 15,
  "minecraft:campfire": 15,
  "minecraft:soul_campfire": 10,
  "minecraft:fire": 15,
  "minecraft:soul_fire": 10,
  "minecraft:end_rod": 14,
  "minecraft:torch": 14,
  "minecraft:wall_torch": 14,
  "minecraft:copper_torch": 14,
  "minecraft:copper_wall_torch": 14,
  "minecraft:soul_torch": 10,
  "minecraft:soul_wall_torch": 10,
  "minecraft:redstone_torch": 7,
  "minecraft:redstone_wall_torch": 7,
  "minecraft:redstone_lamp": 15,
  "minecraft:candle": 12,
  "minecraft:lava": 15,
  "minecraft:magma_block": 3,
  "minecraft:glow_lichen": 7,
  "minecraft:amethyst_cluster": 5,
  "minecraft:amethyst_block": 4,
  "minecraft:crying_obsidian": 10,
  "minecraft:respawn_anchor": 15,
};

export function getBlockLightEmission(blockId: string): number {
  const norm = MaterialRegistry.normalize(blockId);
  const unwaxed = norm.startsWith("minecraft:waxed_")
    ? `minecraft:${norm.slice("minecraft:waxed_".length)}`
    : norm;
  if (EMISSIVE_LIGHT_LEVELS[unwaxed] !== undefined) return EMISSIVE_LIGHT_LEVELS[unwaxed]!;
  if (unwaxed.endsWith("_candle")) return 12;
  return 0;
}

export function isLightTransparentBlock(blockId: string): boolean {
  const raw = blockId.startsWith("minecraft:") ? blockId.slice(10) : blockId;
  const bare = raw.startsWith("waxed_") ? raw.slice(6) : raw;
  return (
    bare === "air" ||
    bare.includes("glass") ||
    bare.includes("leaves") ||
    bare.includes("fence") ||
    bare.endsWith("_bars") ||
    bare.endsWith("_grate") ||
    bare === "chain" ||
    bare.endsWith("_chain") ||
    bare.includes("lantern") ||
    bare.includes("torch") ||
    bare === "end_rod" ||
    bare.endsWith("lightning_rod") ||
    bare.includes("candle") ||
    bare.includes("carpet") ||
    bare.includes("banner") ||
    bare.includes("sign") ||
    bare.startsWith("potted_") ||
    bare === "flower_pot" ||
    bare === "decorated_pot" ||
    bare === "pointed_dripstone" ||
    bare === "amethyst_cluster" ||
    bare.endsWith("_amethyst_bud") ||
    bare === "ladder" ||
    bare.includes("vine") ||
    bare === "hanging_roots" ||
    bare === "spore_blossom" ||
    bare === "glow_lichen"
  );
}

export function isFullOpaqueBlock(blockId: string): boolean {
  if (isLightTransparentBlock(blockId)) return false;
  const raw = blockId.startsWith("minecraft:") ? blockId.slice(10) : blockId;
  const bare = raw.startsWith("waxed_") ? raw.slice(6) : raw;
  if (
    bare === "water" ||
    bare === "lava" ||
    bare.endsWith("_stairs") ||
    bare.endsWith("_slab") ||
    bare.endsWith("_wall") ||
    bare.endsWith("_door") ||
    bare.endsWith("_trapdoor") ||
    bare.endsWith("_bed") ||
    bare.endsWith("_button") ||
    bare.endsWith("_pressure_plate") ||
    bare.endsWith("_skull") ||
    bare.endsWith("_head") ||
    bare === "bell" ||
    bare === "anvil" ||
    bare === "chipped_anvil" ||
    bare === "damaged_anvil"
  ) {
    return false;
  }
  return true;
}

export function createMaterialRamp(
  host: VoxelKernelHost,
  blocksOrPreset: string | readonly string[],
  options: MaterialRampOptions = {},
): MaterialRamp {
  const rawList: readonly string[] =
    typeof blocksOrPreset === "string"
      ? (PRESET_RAMPS[blocksOrPreset.trim().toLowerCase()] ?? [blocksOrPreset])
      : blocksOrPreset;

  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error(
      `shade.ramp() requires a preset name (${Object.keys(PRESET_RAMPS).join(", ")}) or a non-empty array of block IDs.`,
    );
  }

  const validated = rawList.map((id) => host.validateMaterial(id));
  const minSmoothness = options.minSmoothness ?? 0.35;
  const smoothFiltered =
    validated.length > 1
      ? validated.filter((id) => getBlockTextureSmoothness(id) >= minSmoothness)
      : validated;
  const materials = smoothFiltered.length > 0 ? smoothFiltered : validated;

  const resolvedOptions: Required<MaterialRampOptions> = {
    aoWeight: options.aoWeight ?? 0.42,
    heightWeight: options.heightWeight ?? 0.3,
    noiseWeight: options.noiseWeight ?? 0.28,
    noiseScale: options.noiseScale ?? 0.11,
    seed: options.seed ?? 1337,
    minSmoothness,
  };

  return {
    kind: "material_ramp",
    materials,
    options: resolvedOptions,
    sample({ x, y, z, ao = 0.25, heightNorm = 0.5 }: MaterialRampSampleInput): string {
      if (materials.length === 1) return materials[0]!;
      const exposure = 1 - clamp(ao, 0, 1);
      const h = clamp(heightNorm, 0, 1);
      const n =
        0.5 +
        0.5 *
          fbm3D(
            x * resolvedOptions.noiseScale,
            y * resolvedOptions.noiseScale,
            z * resolvedOptions.noiseScale,
            3,
            2.05,
            0.5,
            resolvedOptions.seed,
          );

      const weightSum =
        resolvedOptions.aoWeight + resolvedOptions.heightWeight + resolvedOptions.noiseWeight || 1;
      let score =
        (resolvedOptions.aoWeight * exposure +
          resolvedOptions.heightWeight * h +
          resolvedOptions.noiseWeight * n) /
        weightSum;

      const micro = coherentNoise3D(x * 0.47, y * 0.47, z * 0.47, resolvedOptions.seed + 7919);
      score = clamp(score + (micro * 0.32) / materials.length, 0, 0.9999);

      const idx = Math.min(materials.length - 1, Math.max(0, Math.floor(score * materials.length)));
      return materials[idx]!;
    },
  };
}

export type RampSpec = string | readonly string[] | MaterialRamp;

export type WeatherOptions = {
  /** Ramp preset name (e.g. "stone_weathered", "deepslate_ancient"), array of block IDs, or MaterialRamp. */
  readonly ramp?: RampSpec;
  readonly palette?: RampSpec;
  /** Optional local bounding box (`[[x1,y1,z1],[x2,y2,z2]]`, `[x1,y1,z1,x2,y2,z2]`, or `{ min, max }`). */
  readonly bounds?: BoundsInput;
  /** Optional element group filter (e.g. "walls", "facade"). */
  readonly element?: string;
  readonly group?: string;
  /** Only weather existing blocks whose IDs match this list (e.g. ["stone_bricks"] or "stone_bricks"). */
  readonly onlyMaterials?: string | readonly string[];
  readonly materials?: string | readonly string[];
  /** Preserve stairs and slabs by mapping ramp choices to matching `_stairs`/`_slab` variants (default true). */
  readonly preserveSubBlocks?: boolean;
  /** Seed for deterministic weathering pattern. */
  readonly seed?: number;
};

export function computeWorldVoxelAO(
  host: VoxelKernelHost,
  wx: number,
  wy: number,
  wz: number,
): number {
  let occ = 0;
  let maxOcc = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const dist = Math.hypot(dx, dy, dz);
        const dirBias = dy > 0 ? 1.25 : 1.0;
        const weight = dirBias / dist;
        maxOcc += weight;
        const neighbor = host.getWorldVoxel(wx + dx, wy + dy, wz + dz);
        if (neighbor && isFullOpaqueBlock(neighbor.type)) {
          occ += weight;
        }
      }
    }
  }
  return maxOcc > 0 ? clamp(occ / maxOcc, 0, 1) : 0;
}

function isExposedSurfaceVoxel(
  host: VoxelKernelHost,
  wx: number,
  wy: number,
  wz: number,
): boolean {
  const dirs = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ] as const;
  for (const [dx, dy, dz] of dirs) {
    const n = host.getWorldVoxel(wx + dx, wy + dy, wz + dz);
    if (!n || !isFullOpaqueBlock(n.type)) return true;
  }
  return false;
}

/**
 * Apply 26-neighbor Voxel AO + height + 3D fBm weathering across existing surface blocks,
 * preserving directional `BlockState` and stair/slab/wall geometry automatically.
 * Supports both `weather({ ramp: "deepslate_ancient", ... })` and `weather("deepslate_ancient", { ... })`.
 */
function isReadonlyBlockArray(val: unknown): val is readonly string[] {
  return Array.isArray(val);
}

export function applyVoxelWeathering(
  host: VoxelKernelHost,
  optionsOrRamp: WeatherOptions | RampSpec = {},
  maybeOptions?: Omit<WeatherOptions, "ramp">,
): { updatedCount: number } {
  const options: WeatherOptions =
    typeof optionsOrRamp === "string" ||
    isReadonlyBlockArray(optionsOrRamp) ||
    isMaterialRamp(optionsOrRamp)
      ? { ...maybeOptions, ramp: optionsOrRamp }
      : optionsOrRamp;

  const rampInput = options.ramp ?? options.palette ?? "stone_weathered";
  const ramp = isMaterialRamp(rampInput)
    ? rampInput
    : createMaterialRamp(host, rampInput, options.seed !== undefined ? { seed: options.seed } : {});

  const preserveSubBlocks = options.preserveSubBlocks ?? true;
  const offset = host.getOffset();

  let boxMinX = -Infinity;
  let boxMinY = -Infinity;
  let boxMinZ = -Infinity;
  let boxMaxX = Infinity;
  let boxMaxY = Infinity;
  let boxMaxZ = Infinity;

  if (options.bounds !== undefined) {
    const box = parseBoundsInput(options.bounds, "shade.weather() bounds");
    boxMinX = Math.floor(box.min[0] + offset.x);
    boxMaxX = Math.ceil(box.max[0] + offset.x);
    boxMinY = Math.floor(box.min[1] + offset.y);
    boxMaxY = Math.ceil(box.max[1] + offset.y);
    boxMinZ = Math.floor(box.min[2] + offset.z);
    boxMaxZ = Math.ceil(box.max[2] + offset.z);
  }

  const rawOnly = options.onlyMaterials ?? options.materials;
  const onlyList: readonly string[] | null =
    typeof rawOnly === "string" ? [rawOnly] : Array.isArray(rawOnly) ? rawOnly : null;

  const targetFilter = onlyList
    ? new Set(
        onlyList.flatMap((id) => {
          const norm = MaterialRegistry.normalize(id);
          const fam = resolveSubBlockFamily(norm, (cand) => host.isValidMaterial(cand));
          return [norm, ...(fam.stairs ? [fam.stairs] : []), ...(fam.slab ? [fam.slab] : [])];
        }),
      )
    : null;

  const elementFilter = options.element ?? options.group;
  const candidates: Array<{ node: VoxelNode; element: string }> = [];
  let minY = Infinity;
  let maxY = -Infinity;

  for (const node of host.getAllWorldVoxels()) {
    if (
      node.x < boxMinX ||
      node.x > boxMaxX ||
      node.y < boxMinY ||
      node.y > boxMaxY ||
      node.z < boxMinZ ||
      node.z > boxMaxZ
    ) {
      continue;
    }
    const el = host.getWorldVoxelElement(node.x, node.y, node.z) ?? "default";
    if (elementFilter && el !== elementFilter) continue;

    if (targetFilter) {
      if (!targetFilter.has(node.type)) continue;
    } else {
      const bare = node.type.startsWith("minecraft:") ? node.type.slice(10) : node.type;
      if (
        isLightTransparentBlock(node.type) ||
        getBlockLightEmission(node.type) > 0 ||
        bare === "water" ||
        bare === "lava" ||
        bare.endsWith("_door") ||
        bare.endsWith("_trapdoor") ||
        bare.endsWith("_bed") ||
        bare.endsWith("_button") ||
        bare.endsWith("_pressure_plate")
      ) {
        continue;
      }
    }

    if (!isExposedSurfaceVoxel(host, node.x, node.y, node.z)) continue;

    if (node.y < minY) minY = node.y;
    if (node.y > maxY) maxY = node.y;
    candidates.push({ node, element: el });
  }

  if (candidates.length === 0) return { updatedCount: 0 };
  const spanY = Math.max(1, maxY - minY);

  const updates: Array<{
    x: number;
    y: number;
    z: number;
    type: string;
    state?: BlockState;
    element: string;
  }> = [];

  for (const { node, element } of candidates) {
    const ao = computeWorldVoxelAO(host, node.x, node.y, node.z);
    const heightNorm = (node.y - minY) / spanY;
    const chosenFull = ramp.sample({
      x: node.x,
      y: node.y,
      z: node.z,
      ao,
      heightNorm,
    });

    let nextType = chosenFull;
    if (preserveSubBlocks) {
      const bare = node.type.startsWith("minecraft:") ? node.type.slice(10) : node.type;
      if (bare.endsWith("_stairs")) {
        const fam = resolveSubBlockFamily(chosenFull, (cand) => host.isValidMaterial(cand));
        nextType = fam.stairs ?? node.type;
      } else if (bare.endsWith("_slab")) {
        const fam = resolveSubBlockFamily(chosenFull, (cand) => host.isValidMaterial(cand));
        nextType = fam.slab ?? node.type;
      } else if (bare.endsWith("_wall")) {
        // Keep stone/brick walls as walls instead of inflating them into full blocks!
        const chosenBare = chosenFull.startsWith("minecraft:") ? chosenFull.slice(10) : chosenFull;
        const stem = chosenBare.endsWith("s") ? chosenBare.slice(0, -1) : chosenBare;
        const wallCandA = `minecraft:${chosenBare}_wall`;
        const wallCandB = `minecraft:${stem}_wall`;
        nextType = host.isValidMaterial(wallCandA)
          ? wallCandA
          : host.isValidMaterial(wallCandB)
            ? wallCandB
            : node.type;
      }
    }

    if (nextType !== node.type) {
      updates.push({
        x: node.x,
        y: node.y,
        z: node.z,
        type: nextType,
        state: node.state,
        element,
      });
    }
  }

  for (const u of updates) {
    host.placeWorld(u.x, u.y, u.z, u.type, u.state, u.element);
  }

  return { updatedCount: updates.length };
}

// ---------------- 3D BFS Light Field & Auto Interior Lighting ----------------

export type AutoLightOptions = {
  /** Minimum acceptable block/sky light level on enclosed interior floors (default 8). */
  readonly minLight?: number;
  readonly threshold?: number;
  /** Light block to place (default "lantern"). */
  readonly fixture?: string;
  readonly block?: string;
  readonly material?: string;
  /** Placement style: "hanging", "recessed", or "auto" (default "auto"). */
  readonly style?: "auto" | "hanging" | "recessed";
  /** Optional local bounding box (`[[x1,y1,z1],[x2,y2,z2]]`, `[x1,y1,z1,x2,y2,z2]`, or `{ min, max }`). */
  readonly bounds?: BoundsInput;
  /** Element group name assigned to newly placed light fixtures (default "lighting"). */
  readonly element?: string;
  readonly group?: string;
  /** Hard cap on newly placed lights per call (default 64). */
  readonly maxLights?: number;
};

const MAX_LIGHT_GRID_CELLS = 1_600_000;

/**
 * Simulate 3D Manhattan sky + block-light propagation via typed-array BFS and
 * automatically illuminate enclosed dark interior rooms (`light < minLight`).
 */
export function autoLightInterior(
  host: VoxelKernelHost,
  optionsOrArg: AutoLightOptions | number | string = {},
): { lightsPlaced: number; darkSpotsRemaining: number } {
  const options: AutoLightOptions =
    typeof optionsOrArg === "number"
      ? { minLight: optionsOrArg }
      : typeof optionsOrArg === "string"
        ? { fixture: optionsOrArg }
        : optionsOrArg;

  const minLight = clamp(Math.floor(options.minLight ?? options.threshold ?? 8), 1, 14);
  const fixtureType = host.validateMaterial(
    options.fixture ?? options.block ?? options.material ?? "lantern",
  );
  const fixtureEmission = Math.max(10, getBlockLightEmission(fixtureType) || 15);
  const style = options.style ?? "auto";
  const lightElement = (options.element ?? options.group)?.trim() || "lighting";
  const maxLights = clamp(Math.floor(options.maxLights ?? 64), 1, 256);

  const offset = host.getOffset();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  if (options.bounds !== undefined) {
    const box = parseBoundsInput(options.bounds, "shade.autoLight() bounds");
    minX = Math.floor(box.min[0] + offset.x);
    maxX = Math.ceil(box.max[0] + offset.x);
    minY = Math.floor(box.min[1] + offset.y);
    maxY = Math.ceil(box.max[1] + offset.y);
    minZ = Math.floor(box.min[2] + offset.z);
    maxZ = Math.ceil(box.max[2] + offset.z);
  } else {
    for (const v of host.getAllWorldVoxels()) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      if (v.z > maxZ) maxZ = v.z;
    }
  }

  if (!Number.isFinite(minX) || maxX < minX || maxY < minY || maxZ < minZ) {
    return { lightsPlaced: 0, darkSpotsRemaining: 0 };
  }

  const gx0 = minX - 1;
  const gy0 = minY;
  const gz0 = minZ - 1;
  const sx = maxX - minX + 3;
  const sy = maxY - minY + 2;
  const sz = maxZ - minZ + 3;
  const totalCells = sx * sy * sz;

  if (totalCells <= 0 || totalCells > MAX_LIGHT_GRID_CELLS) {
    throw new Error(
      `autoLight() bounding volume (${sx}x${sy}x${sz} = ${totalCells} cells) exceeds safety limit (${MAX_LIGHT_GRID_CELLS}). Pass smaller bounds.`,
    );
  }

  const strideY = sx;
  const strideZ = sx * sy;
  const idxOf = (lx: number, ly: number, lz: number): number => lx + ly * strideY + lz * strideZ;

  const cellKind = new Uint8Array(totalCells);
  const light = new Uint8Array(totalCells);
  const roofed = new Uint8Array(totalCells);
  const queue = new Int32Array(totalCells);
  let qHead = 0;
  let qTail = 0;

  for (let lz = 0; lz < sz; lz++) {
    const wz = gz0 + lz;
    for (let lx = 0; lx < sx; lx++) {
      const wx = gx0 + lx;
      let skyBlocked = false;
      for (let ly = sy - 1; ly >= 0; ly--) {
        const wy = gy0 + ly;
        const idx = idxOf(lx, ly, lz);
        const v = host.getWorldVoxel(wx, wy, wz);
        if (!v) {
          cellKind[idx] = 0;
          if (!skyBlocked) {
            light[idx] = 15;
            queue[qTail++] = idx;
          } else {
            roofed[idx] = 1;
          }
        } else {
          const emission = getBlockLightEmission(v.type);
          const transparent = isLightTransparentBlock(v.type);
          cellKind[idx] = transparent ? 1 : 2;
          if (!transparent) {
            skyBlocked = true;
          } else if (!skyBlocked) {
            light[idx] = 15;
            queue[qTail++] = idx;
          } else {
            roofed[idx] = 1;
          }
          if (emission > light[idx]!) {
            light[idx] = emission;
            queue[qTail++] = idx;
          }
        }
      }
    }
  }

  const neighborOffsets = [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
  ] as const;

  const runBfs = () => {
    while (qHead < qTail) {
      const cur = queue[qHead++]!;
      const curL = light[cur]!;
      if (curL <= 1) continue;

      const lz = Math.floor(cur / strideZ);
      const rem = cur - lz * strideZ;
      const ly = Math.floor(rem / strideY);
      const lx = rem - ly * strideY;
      const nextL = curL - 1;

      for (const [dx, dy, dz] of neighborOffsets) {
        const nx = lx + dx;
        const ny = ly + dy;
        const nz = lz + dz;
        if (nx < 0 || nx >= sx || ny < 0 || ny >= sy || nz < 0 || nz >= sz) continue;
        const nIdx = idxOf(nx, ny, nz);
        if (cellKind[nIdx] === 2) continue;
        if (light[nIdx]! < nextL) {
          light[nIdx] = nextL;
          queue[qTail++] = nIdx;
        }
      }
    }
  };

  runBfs();

  const isEnclosedHorizontally = (lx: number, ly: number, lz: number): boolean => {
    let wallsFound = 0;
    const rays = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const;
    for (const [rx, rz] of rays) {
      for (let step = 1; step <= 24; step++) {
        const tx = lx + rx * step;
        const tz = lz + rz * step;
        if (tx < 0 || tx >= sx || tz < 0 || tz >= sz) break;
        const k = cellKind[idxOf(tx, ly, tz)];
        if (k === 2 || k === 1) {
          wallsFound++;
          break;
        }
      }
    }
    return wallsFound >= 3;
  };

  const floorCandidates: number[] = [];
  for (let lz = 1; lz < sz - 1; lz++) {
    for (let lx = 1; lx < sx - 1; lx++) {
      for (let ly = 1; ly < sy - 1; ly++) {
        const idx = idxOf(lx, ly, lz);
        if (roofed[idx] !== 1) continue;
        if (cellKind[idx] !== 0) continue;
        if (cellKind[idxOf(lx, ly + 1, lz)] !== 0) continue;
        if (cellKind[idxOf(lx, ly - 1, lz)] !== 2) continue;
        const below = host.getWorldVoxel(gx0 + lx, gy0 + ly - 1, gz0 + lz);
        if (!below || below.type === "minecraft:water" || below.type === "minecraft:lava") continue;
        if (!isEnclosedHorizontally(lx, ly, lz)) continue;
        floorCandidates.push(idx);
      }
    }
  }

  let lightsPlaced = 0;

  const injectLightSource = (lx: number, ly: number, lz: number, blockType: string) => {
    const idx = idxOf(lx, ly, lz);
    host.placeWorld(gx0 + lx, gy0 + ly, gz0 + lz, blockType, undefined, lightElement);
    cellKind[idx] = isLightTransparentBlock(blockType) ? 1 : 2;
    light[idx] = fixtureEmission;
    qHead = 0;
    qTail = 0;
    if (cellKind[idx] === 2) {
      for (const [dx, dy, dz] of neighborOffsets) {
        const nx = lx + dx;
        const ny = ly + dy;
        const nz = lz + dz;
        if (nx < 0 || nx >= sx || ny < 0 || ny >= sy || nz < 0 || nz >= sz) continue;
        const nIdx = idxOf(nx, ny, nz);
        if (cellKind[nIdx] !== 2 && light[nIdx]! < fixtureEmission - 1) {
          light[nIdx] = fixtureEmission - 1;
          queue[qTail++] = nIdx;
        }
      }
    } else {
      queue[qTail++] = idx;
    }
    runBfs();
    lightsPlaced++;
  };

  for (let iter = 0; iter < maxLights; iter++) {
    let darkestIdx = -1;
    let darkestVal = minLight;
    for (let i = 0; i < floorCandidates.length; i++) {
      const idx = floorCandidates[i]!;
      const l = light[idx]!;
      if (l < darkestVal) {
        darkestVal = l;
        darkestIdx = idx;
      }
    }
    if (darkestIdx < 0) break;

    const lz = Math.floor(darkestIdx / strideZ);
    const rem = darkestIdx - lz * strideZ;
    const ly = Math.floor(rem / strideY);
    const lx = rem - ly * strideY;

    // Look upward for ceiling up to 28 blocks (handles tall Gothic cathedral naves!)
    let ceilingY = -1;
    for (let cy = ly + 2; cy <= Math.min(sy - 1, ly + 28); cy++) {
      if (cellKind[idxOf(lx, cy, lz)] === 2) {
        ceilingY = cy;
        break;
      }
    }

    if (ceilingY >= ly + 3 && style !== "recessed" && cellKind[idxOf(lx, ceilingY - 1, lz)] === 0) {
      // For tall cathedral ceilings (> 8 blocks), hang a chain down so the lantern reaches floor light range!
      const maxHangLen = Math.max(0, Math.min(ceilingY - ly - 4, ceilingY - (ly + 6)));
      const lanternY = ceilingY - 1 - maxHangLen;
      let clearDrop = true;
      for (let cy = ceilingY - 1; cy >= lanternY; cy--) {
        if (cellKind[idxOf(lx, cy, lz)] !== 0) {
          clearDrop = false;
          break;
        }
      }
      if (clearDrop) {
        if (maxHangLen > 0 && host.isValidMaterial("chain")) {
          const chainId = host.validateMaterial("chain");
          for (let cy = ceilingY - 1; cy > lanternY; cy--) {
            host.placeWorld(gx0 + lx, gy0 + cy, gz0 + lz, chainId, undefined, lightElement);
            cellKind[idxOf(lx, cy, lz)] = 1;
          }
        }
        injectLightSource(lx, lanternY, lz, fixtureType);
        continue;
      }
    }

    if (ceilingY >= ly + 2 && (style === "recessed" || ceilingY === ly + 2)) {
      const flushBlock = isLightTransparentBlock(fixtureType)
        ? host.validateMaterial("sea_lantern")
        : fixtureType;
      injectLightSource(lx, ceilingY, lz, flushBlock);
      continue;
    }

    injectLightSource(lx, ly, lz, fixtureType);
  }

  let darkSpotsRemaining = 0;
  for (let i = 0; i < floorCandidates.length; i++) {
    if (light[floorCandidates[i]!]! < minLight) darkSpotsRemaining++;
  }

  return { lightsPlaced, darkSpotsRemaining };
}
