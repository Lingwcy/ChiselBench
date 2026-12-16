import type { MaterialCategory } from "../shared/voxel.ts";

export const MATERIAL_CATEGORIES: readonly MaterialCategory[] = [
  {
    id: "basic_structure",
    name: "Basic Structure",
    description: "Essential blocks for foundations, walls, roofs, and frames.",
    keywords: [
      "stone",
      "bricks",
      "log",
      "planks",
      "andesite",
      "diorite",
      "deepslate",
      "tuff",
      "stairs",
      "slab",
      "quartz",
    ],
  },
  {
    id: "wood_timber",
    name: "Wood & Timber",
    description: "Logs, planks, fences, doors, trapdoors, signs, and timber accents.",
    keywords: [
      "oak",
      "spruce",
      "birch",
      "jungle",
      "acacia",
      "dark_oak",
      "mangrove",
      "cherry",
      "pale_oak",
      "bamboo",
      "crimson",
      "warped",
    ],
  },
  {
    id: "organic_colors",
    name: "Organic & Soft Palette",
    description: "Terracotta, wool, concrete, sandstone, resin, and clay for facades and figures.",
    keywords: ["terracotta", "wool", "concrete", "sandstone", "sand", "clay", "mud", "resin"],
  },
  {
    id: "nature_environment",
    name: "Nature & Landscaping",
    description: "Blocks for trees, gardens, terrain, caves, corals, and water features.",
    keywords: [
      "leaves",
      "grass",
      "water",
      "dirt",
      "moss",
      "gravel",
      "ice",
      "snow",
      "flower",
      "vine",
      "azalea",
      "dripstone",
    ],
  },
  {
    id: "decorative_detail",
    name: "Details, Glass & Lighting",
    description: "Windows, lighting fixtures, spires, metals, copper variants, and interior accents.",
    keywords: [
      "glass",
      "glowstone",
      "lantern",
      "sea_lantern",
      "shroomlight",
      "iron",
      "gold",
      "copper",
      "lightning_rod",
      "bookshelf",
      "torch",
      "chain",
    ],
  },
  {
    id: "vibrant_palette",
    name: "Vibrant Colors",
    description: "Colored wool, concrete, terracotta, shulker boxes, and stained glass.",
    keywords: [
      "red",
      "blue",
      "green",
      "yellow",
      "cyan",
      "magenta",
      "orange",
      "purple",
      "black",
      "white",
      "pink",
      "lime",
      "light_blue",
    ],
  },
];

const COLORS = [
  "white",
  "orange",
  "magenta",
  "light_blue",
  "yellow",
  "lime",
  "pink",
  "gray",
  "light_gray",
  "cyan",
  "purple",
  "blue",
  "brown",
  "green",
  "red",
  "black",
] as const;

const WOOD_TYPES = [
  "oak",
  "spruce",
  "birch",
  "jungle",
  "acacia",
  "dark_oak",
  "mangrove",
  "cherry",
  "pale_oak",
  "bamboo",
  "crimson",
  "warped",
] as const;

const CORAL_TYPES = ["tube", "brain", "bubble", "fire", "horn"] as const;

const COPPER_OXIDATION_PREFIXES = ["", "exposed_", "weathered_", "oxidized_"] as const;

const BASE_BLOCKS: readonly string[] = [
  // Air & fluids
  "air",
  "water",
  "lava",

  // Stone & masonry
  "stone",
  "stone_stairs",
  "stone_slab",
  "smooth_stone",
  "smooth_stone_slab",
  "cobblestone",
  "cobblestone_stairs",
  "cobblestone_slab",
  "cobblestone_wall",
  "mossy_cobblestone",
  "mossy_cobblestone_stairs",
  "mossy_cobblestone_slab",
  "mossy_cobblestone_wall",
  "stone_bricks",
  "stone_brick_stairs",
  "stone_brick_slab",
  "stone_brick_wall",
  "mossy_stone_bricks",
  "mossy_stone_brick_stairs",
  "mossy_stone_brick_slab",
  "mossy_stone_brick_wall",
  "cracked_stone_bricks",
  "chiseled_stone_bricks",
  "granite",
  "granite_stairs",
  "granite_slab",
  "granite_wall",
  "polished_granite",
  "polished_granite_stairs",
  "polished_granite_slab",
  "diorite",
  "diorite_stairs",
  "diorite_slab",
  "diorite_wall",
  "polished_diorite",
  "polished_diorite_stairs",
  "polished_diorite_slab",
  "andesite",
  "andesite_stairs",
  "andesite_slab",
  "andesite_wall",
  "polished_andesite",
  "polished_andesite_stairs",
  "polished_andesite_slab",
  "deepslate",
  "cobbled_deepslate",
  "cobbled_deepslate_stairs",
  "cobbled_deepslate_slab",
  "cobbled_deepslate_wall",
  "polished_deepslate",
  "polished_deepslate_stairs",
  "polished_deepslate_slab",
  "polished_deepslate_wall",
  "deepslate_bricks",
  "deepslate_brick_stairs",
  "deepslate_brick_slab",
  "deepslate_brick_wall",
  "cracked_deepslate_bricks",
  "deepslate_tiles",
  "deepslate_tile_stairs",
  "deepslate_tile_slab",
  "deepslate_tile_wall",
  "cracked_deepslate_tiles",
  "chiseled_deepslate",
  "reinforced_deepslate",
  "tuff",
  "tuff_stairs",
  "tuff_slab",
  "tuff_wall",
  "polished_tuff",
  "polished_tuff_stairs",
  "polished_tuff_slab",
  "polished_tuff_wall",
  "tuff_bricks",
  "tuff_brick_stairs",
  "tuff_brick_slab",
  "tuff_brick_wall",
  "chiseled_tuff",
  "chiseled_tuff_bricks",
  "calcite",
  "dripstone_block",
  "pointed_dripstone",
  "blackstone",
  "blackstone_stairs",
  "blackstone_slab",
  "blackstone_wall",
  "polished_blackstone",
  "polished_blackstone_stairs",
  "polished_blackstone_slab",
  "polished_blackstone_wall",
  "polished_blackstone_button",
  "polished_blackstone_pressure_plate",
  "polished_blackstone_bricks",
  "polished_blackstone_brick_stairs",
  "polished_blackstone_brick_slab",
  "polished_blackstone_brick_wall",
  "cracked_polished_blackstone_bricks",
  "chiseled_polished_blackstone",
  "gilded_blackstone",
  "basalt",
  "polished_basalt",
  "smooth_basalt",
  "obsidian",
  "crying_obsidian",
  "bedrock",
  "lodestone",
  "ancient_debris",
  "respawn_anchor",

  // Bricks, mud, resin, quartz, sandstone, prismarine, nether, end
  "bricks",
  "brick_stairs",
  "brick_slab",
  "brick_wall",
  "packed_mud",
  "mud_bricks",
  "mud_brick_stairs",
  "mud_brick_slab",
  "mud_brick_wall",
  "resin_block",
  "resin_bricks",
  "resin_brick_stairs",
  "resin_brick_slab",
  "resin_brick_wall",
  "chiseled_resin_bricks",
  "resin_clump",
  "quartz_block",
  "quartz_stairs",
  "quartz_slab",
  "quartz_pillar",
  "quartz_bricks",
  "chiseled_quartz_block",
  "smooth_quartz",
  "smooth_quartz_stairs",
  "smooth_quartz_slab",
  "sandstone",
  "sandstone_stairs",
  "sandstone_slab",
  "sandstone_wall",
  "chiseled_sandstone",
  "cut_sandstone",
  "cut_sandstone_slab",
  "smooth_sandstone",
  "smooth_sandstone_stairs",
  "smooth_sandstone_slab",
  "red_sandstone",
  "red_sandstone_stairs",
  "red_sandstone_slab",
  "red_sandstone_wall",
  "chiseled_red_sandstone",
  "cut_red_sandstone",
  "cut_red_sandstone_slab",
  "smooth_red_sandstone",
  "smooth_red_sandstone_stairs",
  "smooth_red_sandstone_slab",
  "prismarine",
  "prismarine_stairs",
  "prismarine_slab",
  "prismarine_wall",
  "prismarine_bricks",
  "prismarine_brick_stairs",
  "prismarine_brick_slab",
  "dark_prismarine",
  "dark_prismarine_stairs",
  "dark_prismarine_slab",
  "netherrack",
  "magma_block",
  "nether_bricks",
  "nether_brick_stairs",
  "nether_brick_slab",
  "nether_brick_wall",
  "nether_brick_fence",
  "red_nether_bricks",
  "red_nether_brick_stairs",
  "red_nether_brick_slab",
  "red_nether_brick_wall",
  "chiseled_nether_bricks",
  "cracked_nether_bricks",
  "nether_wart_block",
  "warped_wart_block",
  "nether_wart",
  "end_stone",
  "end_stone_bricks",
  "end_stone_brick_stairs",
  "end_stone_brick_slab",
  "end_stone_brick_wall",
  "purpur_block",
  "purpur_pillar",
  "purpur_stairs",
  "purpur_slab",
  "end_portal_frame",
  "chorus_plant",
  "chorus_flower",
  "dragon_egg",

  // Nature, caves & terrain
  "grass_block",
  "dirt",
  "coarse_dirt",
  "rooted_dirt",
  "podzol",
  "mycelium",
  "dirt_path",
  "farmland",
  "mud",
  "mangrove_roots",
  "muddy_mangrove_roots",
  "mangrove_propagule",
  "clay",
  "gravel",
  "sand",
  "red_sand",
  "soul_sand",
  "soul_soil",
  "moss_block",
  "moss_carpet",
  "pale_moss_block",
  "pale_moss_carpet",
  "pale_hanging_moss",
  "snow_block",
  "snow",
  "powder_snow",
  "ice",
  "packed_ice",
  "blue_ice",
  "hay_block",
  "dried_kelp_block",
  "honeycomb_block",
  "melon",
  "pumpkin",
  "carved_pumpkin",
  "jack_o_lantern",
  "cactus",
  "cactus_flower",
  "bamboo",
  "sugar_cane",
  "azalea",
  "flowering_azalea",
  "azalea_leaves",
  "flowering_azalea_leaves",
  "spore_blossom",
  "hanging_roots",
  "big_dripleaf",
  "big_dripleaf_stem",
  "small_dripleaf",
  "cave_vines",
  "cave_vines_plant",
  "weeping_vines",
  "weeping_vines_plant",
  "twisting_vines",
  "twisting_vines_plant",
  "vine",
  "glow_lichen",
  "lily_pad",
  "short_grass",
  "tall_grass",
  "short_dry_grass",
  "tall_dry_grass",
  "bush",
  "firefly_bush",
  "fern",
  "large_fern",
  "dead_bush",
  "pink_petals",
  "wildflowers",
  "leaf_litter",
  "dandelion",
  "poppy",
  "blue_orchid",
  "allium",
  "azure_bluet",
  "red_tulip",
  "orange_tulip",
  "white_tulip",
  "pink_tulip",
  "oxeye_daisy",
  "cornflower",
  "lily_of_the_valley",
  "wither_rose",
  "torchflower",
  "open_eyeblossom",
  "closed_eyeblossom",
  "sunflower",
  "rose_bush",
  "peony",
  "lilac",
  "brown_mushroom",
  "red_mushroom",
  "brown_mushroom_block",
  "red_mushroom_block",
  "mushroom_stem",
  "crimson_fungus",
  "warped_fungus",
  "crimson_roots",
  "warped_roots",
  "nether_sprouts",
  "kelp",
  "kelp_plant",
  "seagrass",
  "tall_seagrass",
  "sea_pickle",
  "frogspawn",
  "turtle_egg",
  "sniffer_egg",

  // Sculk
  "sculk",
  "sculk_vein",
  "sculk_catalyst",
  "sculk_sensor",
  "calibrated_sculk_sensor",
  "sculk_shrieker",

  // Metals, gems, ores & spires
  "iron_block",
  "gold_block",
  "diamond_block",
  "emerald_block",
  "lapis_block",
  "redstone_block",
  "coal_block",
  "netherite_block",
  "raw_iron_block",
  "raw_copper_block",
  "raw_gold_block",
  "coal_ore",
  "iron_ore",
  "copper_ore",
  "gold_ore",
  "redstone_ore",
  "emerald_ore",
  "lapis_ore",
  "diamond_ore",
  "deepslate_coal_ore",
  "deepslate_iron_ore",
  "deepslate_copper_ore",
  "deepslate_gold_ore",
  "deepslate_redstone_ore",
  "deepslate_emerald_ore",
  "deepslate_lapis_ore",
  "deepslate_diamond_ore",
  "nether_gold_ore",
  "nether_quartz_ore",
  "amethyst_block",
  "budding_amethyst",
  "amethyst_cluster",
  "large_amethyst_bud",
  "medium_amethyst_bud",
  "small_amethyst_bud",
  "iron_bars",
  "iron_door",
  "iron_trapdoor",
  "chain",
  "iron_chain",
  "heavy_weighted_pressure_plate",
  "light_weighted_pressure_plate",
  "anvil",
  "chipped_anvil",
  "damaged_anvil",
  "heavy_core",

  // Glass & lighting
  "glass",
  "glass_pane",
  "tinted_glass",
  "glowstone",
  "sea_lantern",
  "shroomlight",
  "lantern",
  "soul_lantern",
  "torch",
  "wall_torch",
  "soul_torch",
  "soul_wall_torch",
  "redstone_torch",
  "redstone_wall_torch",
  "copper_torch",
  "copper_wall_torch",
  "redstone_lamp",
  "end_rod",
  "ochre_froglight",
  "verdant_froglight",
  "pearlescent_froglight",
  "beacon",
  "conduit",
  "campfire",
  "soul_campfire",
  "candle",
  "fire",
  "soul_fire",
  "nether_portal",

  // Interiors, utility, skulls & redstone
  "bookshelf",
  "chiseled_bookshelf",
  "lectern",
  "crafting_table",
  "crafter",
  "furnace",
  "blast_furnace",
  "smoker",
  "chest",
  "trapped_chest",
  "barrel",
  "ender_chest",
  "shulker_box",
  "enchanting_table",
  "brewing_stand",
  "cauldron",
  "water_cauldron",
  "lava_cauldron",
  "powder_snow_cauldron",
  "loom",
  "cartography_table",
  "smithing_table",
  "fletching_table",
  "grindstone",
  "stonecutter",
  "composter",
  "beehive",
  "bee_nest",
  "note_block",
  "jukebox",
  "bell",
  "decorated_pot",
  "flower_pot",
  "cake",
  "item_frame",
  "glow_item_frame",
  "painting",
  "skeleton_skull",
  "wither_skeleton_skull",
  "player_head",
  "zombie_head",
  "creeper_head",
  "dragon_head",
  "piglin_head",
  "spawner",
  "trial_spawner",
  "vault",
  "ladder",
  "scaffolding",
  "rail",
  "powered_rail",
  "detector_rail",
  "activator_rail",
  "lever",
  "stone_button",
  "stone_pressure_plate",
  "daylight_detector",
  "target",
  "tripwire_hook",
  "tripwire",
  "redstone_wire",
  "repeater",
  "comparator",
  "piston",
  "sticky_piston",
  "observer",
  "hopper",
  "dispenser",
  "dropper",
  "tnt",
  "terracotta",
  "bone_block",
  "slime_block",
  "honey_block",
  "sponge",
  "wet_sponge",
  "cobweb",
];

const POTTED_PLANTS: readonly string[] = [
  "oak_sapling",
  "spruce_sapling",
  "birch_sapling",
  "jungle_sapling",
  "acacia_sapling",
  "dark_oak_sapling",
  "mangrove_propagule",
  "cherry_sapling",
  "pale_oak_sapling",
  "fern",
  "dandelion",
  "poppy",
  "blue_orchid",
  "allium",
  "azure_bluet",
  "red_tulip",
  "orange_tulip",
  "white_tulip",
  "pink_tulip",
  "oxeye_daisy",
  "cornflower",
  "lily_of_the_valley",
  "wither_rose",
  "torchflower",
  "open_eyeblossom",
  "closed_eyeblossom",
  "red_mushroom",
  "brown_mushroom",
  "dead_bush",
  "cactus",
  "bamboo",
  "azalea_bush",
  "flowering_azalea_bush",
  "crimson_fungus",
  "warped_fungus",
  "crimson_roots",
  "warped_roots",
];

/**
 * Common legacy/LLM block aliases automatically canonicalized to valid modern Minecraft IDs.
 */
const LEGACY_BLOCK_ALIASES: Readonly<Record<string, string>> = {
  grass: "short_grass",
  grass_path: "dirt_path",
  magma: "magma_block",
  lit_pumpkin: "jack_o_lantern",
  redstone_dust: "redstone_wire",
  wooden_planks: "oak_planks",
  wooden_slab: "oak_slab",
  wooden_stairs: "oak_stairs",
  wooden_door: "oak_door",
  wooden_trapdoor: "oak_trapdoor",
  wooden_pressure_plate: "oak_pressure_plate",
  wooden_button: "oak_button",
  cobblestone_fence: "cobblestone_wall",
  glow_berries: "cave_vines",
  dripstone: "pointed_dripstone",
  quartz: "quartz_block",
  smooth_quartz_block: "smooth_quartz",
  bricks_block: "bricks",
  bricks_stairs: "brick_stairs",
  bricks_slab: "brick_slab",
  bricks_wall: "brick_wall",
};

function buildDefaultMaterialIds(): string[] {
  const ids = new Set<string>();
  for (const id of BASE_BLOCKS) ids.add(`minecraft:${id}`);

  // Full copper family (unwaxed + waxed across all 4 oxidation states)
  for (const prefix of COPPER_OXIDATION_PREFIXES) {
    const baseBlock = prefix === "" ? "copper_block" : `${prefix}copper`;
    const stems = [
      baseBlock,
      `${prefix}chiseled_copper`,
      `${prefix}copper_grate`,
      `${prefix}copper_bulb`,
      `${prefix}copper_door`,
      `${prefix}copper_trapdoor`,
      `${prefix}copper_bars`,
      `${prefix}copper_chain`,
      `${prefix}copper_lantern`,
      `${prefix}lightning_rod`,
      `${prefix}cut_copper`,
      `${prefix}cut_copper_stairs`,
      `${prefix}cut_copper_slab`,
    ];
    for (const s of stems) {
      ids.add(`minecraft:${s}`);
      ids.add(`minecraft:waxed_${s}`);
    }
  }

  for (const plant of POTTED_PLANTS) {
    ids.add(`minecraft:potted_${plant}`);
  }

  for (const coral of CORAL_TYPES) {
    ids.add(`minecraft:${coral}_coral`);
    ids.add(`minecraft:${coral}_coral_block`);
    ids.add(`minecraft:${coral}_coral_fan`);
    ids.add(`minecraft:${coral}_coral_wall_fan`);
    ids.add(`minecraft:dead_${coral}_coral`);
    ids.add(`minecraft:dead_${coral}_coral_block`);
    ids.add(`minecraft:dead_${coral}_coral_fan`);
    ids.add(`minecraft:dead_${coral}_coral_wall_fan`);
  }

  for (const color of COLORS) {
    ids.add(`minecraft:${color}_wool`);
    ids.add(`minecraft:${color}_carpet`);
    ids.add(`minecraft:${color}_concrete`);
    ids.add(`minecraft:${color}_concrete_powder`);
    ids.add(`minecraft:${color}_terracotta`);
    ids.add(`minecraft:${color}_glazed_terracotta`);
    ids.add(`minecraft:${color}_stained_glass`);
    ids.add(`minecraft:${color}_stained_glass_pane`);
    ids.add(`minecraft:${color}_bed`);
    ids.add(`minecraft:${color}_candle`);
    ids.add(`minecraft:${color}_banner`);
    ids.add(`minecraft:${color}_wall_banner`);
    ids.add(`minecraft:${color}_shulker_box`);
  }

  for (const wood of WOOD_TYPES) {
    ids.add(`minecraft:${wood}_planks`);
    ids.add(`minecraft:${wood}_stairs`);
    ids.add(`minecraft:${wood}_slab`);
    ids.add(`minecraft:${wood}_fence`);
    ids.add(`minecraft:${wood}_fence_gate`);
    ids.add(`minecraft:${wood}_door`);
    ids.add(`minecraft:${wood}_trapdoor`);
    ids.add(`minecraft:${wood}_button`);
    ids.add(`minecraft:${wood}_pressure_plate`);
    ids.add(`minecraft:${wood}_sign`);
    ids.add(`minecraft:${wood}_wall_sign`);
    ids.add(`minecraft:${wood}_hanging_sign`);
    ids.add(`minecraft:${wood}_wall_hanging_sign`);
    ids.add(`minecraft:${wood}_shelf`);

    if (wood === "bamboo") {
      ids.add("minecraft:bamboo_block");
      ids.add("minecraft:stripped_bamboo_block");
      ids.add("minecraft:bamboo_mosaic");
      ids.add("minecraft:bamboo_mosaic_stairs");
      ids.add("minecraft:bamboo_mosaic_slab");
    } else if (wood === "crimson" || wood === "warped") {
      ids.add(`minecraft:${wood}_stem`);
      ids.add(`minecraft:stripped_${wood}_stem`);
      ids.add(`minecraft:${wood}_hyphae`);
      ids.add(`minecraft:stripped_${wood}_hyphae`);
      ids.add(`minecraft:${wood}_nylium`);
    } else {
      ids.add(`minecraft:${wood}_log`);
      ids.add(`minecraft:stripped_${wood}_log`);
      ids.add(`minecraft:${wood}_wood`);
      ids.add(`minecraft:stripped_${wood}_wood`);
      ids.add(`minecraft:${wood}_leaves`);
      ids.add(`minecraft:${wood}_sapling`);
    }
  }

  return Array.from(ids).sort();
}

export const DEFAULT_MATERIAL_IDS: readonly string[] = buildDefaultMaterialIds();

/**
 * Validated Minecraft block material registry with smart plural/legacy canonicalization
 * and helpful similarity suggestions.
 */
export class MaterialRegistry {
  private readonly validIds: Set<string>;
  private readonly idList: readonly string[];

  constructor(materialIds: readonly string[] = DEFAULT_MATERIAL_IDS) {
    const normalized = new Set<string>();
    for (const id of materialIds) {
      const norm = MaterialRegistry.normalize(id);
      if (norm) normalized.add(norm);
    }
    this.validIds = normalized;
    this.idList = Array.from(normalized).sort();
  }

  static normalize(id: string): string {
    if (typeof id !== "string") return "";
    // Strip optional inline blockstate bracket `[facing=north,...]` if caller passed WorldEdit syntax
    const bracketIdx = id.indexOf("[");
    const rawPart = (bracketIdx >= 0 ? id.slice(0, bracketIdx) : id).trim().toLowerCase();
    if (!rawPart) return "";

    let ns = "minecraft";
    let bare = rawPart;
    const colonIdx = rawPart.indexOf(":");
    if (colonIdx >= 0) {
      ns = rawPart.slice(0, colonIdx) || "minecraft";
      bare = rawPart.slice(colonIdx + 1);
    }
    if (!bare) return "";

    if (ns === "minecraft") {
      if (LEGACY_BLOCK_ALIASES[bare]) {
        bare = LEGACY_BLOCK_ALIASES[bare]!;
      } else {
        // Canonicalize common plural stem mistakes e.g. `deepslate_bricks_stairs` -> `deepslate_brick_stairs`
        bare = bare.replace(
          /_(brick|tile)s_(stairs|slab|wall|fence)$/,
          "_$1_$2",
        );
      }
    }

    return `${ns}:${bare}`;
  }

  isValid(id: string): boolean {
    const normalized = MaterialRegistry.normalize(id);
    return normalized.length > 0 && this.validIds.has(normalized);
  }

  search(query: string, limit = 25): string[] {
    const q = query.trim().toLowerCase().replace(/\s+/g, "_");
    if (!q) return this.idList.slice(0, limit);
    const exactPrefix: string[] = [];
    const contains: string[] = [];
    for (const id of this.idList) {
      const bare = id.startsWith("minecraft:") ? id.slice("minecraft:".length) : id;
      if (bare === q || id === q) {
        exactPrefix.unshift(id);
      } else if (bare.startsWith(q)) {
        exactPrefix.push(id);
      } else if (bare.includes(q)) {
        contains.push(id);
      }
    }
    return [...exactPrefix, ...contains].slice(0, limit);
  }

  suggestSimilar(id: string, limit = 5): string[] {
    const normalized = MaterialRegistry.normalize(id);
    const bare = normalized.startsWith("minecraft:")
      ? normalized.slice("minecraft:".length)
      : normalized;
    const tokens = bare.split("_").filter((token) => token.length >= 2);
    if (tokens.length === 0) return this.search(bare, limit);

    const scored: Array<{ id: string; score: number }> = [];
    for (const candidate of this.idList) {
      const candidateBare = candidate.startsWith("minecraft:")
        ? candidate.slice("minecraft:".length)
        : candidate;
      let score = 0;
      for (const token of tokens) {
        if (candidateBare.includes(token)) score += token.length;
      }
      if (score > 0) scored.push({ id: candidate, score });
    }
    scored.sort((a, b) => b.score - a.score || a.id.length - b.id.length);
    return scored.slice(0, limit).map((item) => item.id);
  }

  listCategories(): readonly MaterialCategory[] {
    return MATERIAL_CATEGORIES;
  }

  getByCategory(categoryId: string, perKeywordLimit = 10): {
    category: MaterialCategory;
    materials: Record<string, string[]>;
  } | null {
    const category = MATERIAL_CATEGORIES.find((item) => item.id === categoryId);
    if (!category) return null;
    const materials: Record<string, string[]> = {};
    for (const keyword of category.keywords) {
      materials[keyword] = this.search(keyword, perKeywordLimit);
    }
    return { category, materials };
  }

  getAll(): readonly string[] {
    return this.idList;
  }

  get size(): number {
    return this.validIds.size;
  }
}

export const defaultMaterialRegistry = new MaterialRegistry();
