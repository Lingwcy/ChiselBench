import type { BlockState, VoxelNode } from "../../shared/voxel.ts";
import { computeSplineRMF } from "./curves.ts";
import {
  clamp,
  fbm3D,
  isVec3Candidate,
  lerp,
  norm3,
  parseBoundsInput,
  resolveSubBlockFamily,
  toVec3,
  type BoundsInput,
  type Vec3,
  type Vec3Input,
} from "./math3d.ts";
import type { VoxelKernelHost } from "./shading.ts";
import type { TerrainController } from "./terrain.ts";

export type TreeSpecies =
  | "oak"
  | "cherry_blossom"
  | "ancient_pine"
  | "weeping_willow"
  | "spruce"
  | "birch"
  | "jungle_giant";

export type TreeOptions = {
  readonly position?: Vec3Input;
  readonly species?: TreeSpecies;
  readonly height?: number;
  readonly crownRadius?: number;
  readonly trunkRadius?: number;
  /** Optional lean vector `[dx, dz]` for windswept pine or overhanging cherry blossom trees. */
  readonly lean?: readonly [number, number];
  readonly woodMaterial?: string;
  readonly leafMaterial?: string;
  readonly seed?: number;
  readonly addRoots?: boolean;
  readonly addGroundPetals?: boolean;
  readonly element?: string;
};

export type PoissonItemKind =
  | "tree"
  | "bush"
  | "rock"
  | "wildflower"
  | "grass"
  | "lantern_post";

export type PoissonScatterItem = {
  readonly kind?: PoissonItemKind;
  readonly weight?: number;
  readonly species?: TreeSpecies;
  readonly block?: string;
  readonly minSlope?: number;
  readonly maxSlope?: number;
};

export type PoissonScatterOptions = {
  readonly bounds?: BoundsInput;
  /** Minimum blue-noise separation distance in blocks (default 5). */
  readonly minDist?: number;
  readonly maxCount?: number;
  readonly seed?: number;
  readonly items?: ReadonlyArray<PoissonScatterItem | string>;
  /** Exclude a 2D Margin around existing non-terrain building elements (default 2). */
  readonly avoidBuildingsMargin?: number;
  readonly maxSlope?: number;
  readonly element?: string;
};

export type DrapeVinesOptions = {
  readonly bounds?: BoundsInput;
  /** Target element filter (e.g. `"roof"` or `"walls"`). */
  readonly targetElement?: string;
  /** Fraction of eligible eave/ledge edges that sprout hanging foliage (0..1, default 0.34). */
  readonly density?: number;
  readonly maxLength?: number;
  readonly vineMaterial?: string;
  readonly accentLeafMaterial?: string;
  readonly addMossCaps?: boolean;
  readonly seed?: number;
  readonly element?: string;
};

export type GeodesicPathOptions = {
  readonly from?: Vec3Input;
  readonly to?: Vec3Input;
  readonly waypoints?: ReadonlyArray<Vec3Input>;
  /** Path half-width radius in blocks (default 1.6 -> ~3-4 blocks wide). */
  readonly width?: number;
  /** Penalty weight against steep slope climbing in A* geodesic routing (default 10). */
  readonly slopePenalty?: number;
  readonly palette?: ReadonlyArray<string>;
  readonly bridgeMaterial?: string;
  readonly bridgeRailingMaterial?: string;
  readonly addLanterns?: boolean;
  readonly lanternSpacing?: number;
  readonly fitSlabs?: boolean;
  readonly seed?: number;
  readonly element?: string;
};

function makePrng(seed: number): () => number {
  let s = (seed | 0) ^ 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function placeLocal(
  host: VoxelKernelHost,
  lx: number,
  ly: number,
  lz: number,
  material: string,
  state?: BlockState,
  element?: string,
): void {
  const off = host.getOffset();
  host.placeWorld(
    Math.floor(lx) + off.x,
    Math.floor(ly) + off.y,
    Math.floor(lz) + off.z,
    material,
    state,
    element,
  );
}

function getLocalVoxel(
  host: VoxelKernelHost,
  lx: number,
  ly: number,
  lz: number,
): VoxelNode | undefined {
  const off = host.getOffset();
  return host.getWorldVoxel(Math.floor(lx) + off.x, Math.floor(ly) + off.y, Math.floor(lz) + off.z);
}

// ---------------- 1. 3D Space Colonization + Pipe-Model Botanical Trees ----------------

type TreeNode = {
  pos: [number, number, number];
  parent: number;
  children: number[];
  flow: number;
  radius: number;
  isTip: boolean;
};

const SPECIES_DEFAULTS: Readonly<
  Record<
    TreeSpecies,
    {
      readonly wood: string;
      readonly leaves: string;
      readonly height: number;
      readonly crownRadius: number;
      readonly trunkFrac: number;
    }
  >
> = {
  oak: { wood: "oak_wood", leaves: "oak_leaves", height: 12, crownRadius: 6, trunkFrac: 0.42 },
  cherry_blossom: {
    wood: "cherry_wood",
    leaves: "cherry_leaves",
    height: 13,
    crownRadius: 8,
    trunkFrac: 0.38,
  },
  ancient_pine: {
    wood: "spruce_wood",
    leaves: "spruce_leaves",
    height: 15,
    crownRadius: 7,
    trunkFrac: 0.48,
  },
  weeping_willow: {
    wood: "oak_wood",
    leaves: "oak_leaves",
    height: 12,
    crownRadius: 7,
    trunkFrac: 0.45,
  },
  spruce: {
    wood: "spruce_log",
    leaves: "spruce_leaves",
    height: 16,
    crownRadius: 5,
    trunkFrac: 0.25,
  },
  birch: {
    wood: "birch_log",
    leaves: "birch_leaves",
    height: 11,
    crownRadius: 4,
    trunkFrac: 0.44,
  },
  jungle_giant: {
    wood: "jungle_wood",
    leaves: "jungle_leaves",
    height: 22,
    crownRadius: 9,
    trunkFrac: 0.58,
  },
};

export function buildSpaceColonizationTree(
  host: VoxelKernelHost,
  terrain: TerrainController,
  posOrOpts: TreeOptions | Vec3Input,
  maybeOpts: Omit<TreeOptions, "position"> = {},
): { placedCount: number; branchNodes: number } {
  const opts: TreeOptions = isVec3Candidate(posOrOpts)
    ? { ...maybeOpts, position: posOrOpts }
    : posOrOpts;

  const species: TreeSpecies = opts.species ?? "oak";
  const spec = SPECIES_DEFAULTS[species];
  const rawPos = opts.position ? toVec3(opts.position) : [0, terrain.heightAt(0, 0) + 1, 0];
  const bx = Math.floor(rawPos[0]!);
  const by = Math.floor(rawPos[1]!);
  const bz = Math.floor(rawPos[2]!);

  const seed = Math.floor(opts.seed ?? (bx * 73856093) ^ (bz * 19349663) ^ 1337);
  const rand = makePrng(seed);

  const height = Math.max(5, Math.floor(opts.height ?? spec.height));
  const crownR = Math.max(2.5, opts.crownRadius ?? spec.crownRadius);
  const woodMat = host.validateMaterial(opts.woodMaterial ?? spec.wood);
  const leafMat = host.validateMaterial(opts.leafMaterial ?? spec.leaves);
  const element = opts.element?.trim() || "flora";

  const defaultLean: readonly [number, number] =
    species === "cherry_blossom" || species === "ancient_pine"
      ? [(rand() - 0.5) * crownR * 0.75, (rand() - 0.5) * crownR * 0.75]
      : [0, 0];
  const [leanX, leanZ] = opts.lean ?? defaultLean;

  // Dedicated fast conical tier builder for alpine spruce
  if (species === "spruce") {
    return buildAlpineSpruce(host, [bx, by, bz], height, crownR, woodMat, leafMat, element, rand);
  }

  // 1. Sample 3D Auxin Attraction Cloud inside species-specific crown envelope
  const attractors: Array<[number, number, number]> = [];
  const attractorCount = clamp(Math.round(crownR * crownR * 2.8), 60, 260);
  const crownBaseY = by + height * spec.trunkFrac;
  const crownCenterX = bx + leanX;
  const crownCenterY = by + height * 0.74;
  const crownCenterZ = bz + leanZ;
  const crownHalfH = Math.max(2.2, height - (crownBaseY - by));

  let attempts = 0;
  while (attractors.length < attractorCount && attempts < attractorCount * 8) {
    attempts++;
    const u = rand() * 2 - 1;
    const v = rand() * 2 - 1;
    const w = rand() * 2 - 1;
    const rSq = u * u + v * v * 1.45 + w * w;
    if (rSq > 1.0 || rSq < 0.08) continue;

    let ax = crownCenterX + u * crownR;
    let ay = crownCenterY + v * crownHalfH * 0.58;
    let az = crownCenterZ + w * crownR;

    if (species === "ancient_pine") {
      // Quantize Y into 3-4 distinct horizontal bonsai cloud tiers
      const tiers = 4;
      const normY = clamp((ay - crownBaseY) / Math.max(1, crownHalfH), 0, 0.999);
      const tierY = crownBaseY + (Math.floor(normY * tiers) / (tiers - 1)) * crownHalfH;
      ay = lerp(ay, tierY, 0.78);
    } else if (species === "cherry_blossom") {
      // Wide umbrella dome with slightly hollow interior
      if (v < -0.25) continue;
      ax += (rand() - 0.5) * 1.5;
      az += (rand() - 0.5) * 1.5;
    }

    if (ay >= by + 2.5) {
      attractors.push([ax, ay, az]);
    }
  }

  // 2. Initialize curved trunk skeleton from ground up to lower crown
  const nodes: TreeNode[] = [
    { pos: [bx + 0.5, by, bz + 0.5], parent: -1, children: [], flow: 0, radius: 1, isTip: false },
  ];
  const stepLen = 1.25;
  const trunkSteps = Math.max(2, Math.floor((crownBaseY - by) / stepLen));
  for (let i = 1; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    // Smooth S-bend trunk lean
    const bend = t * t * (3 - 2 * t);
    const px = bx + 0.5 + leanX * 0.65 * bend + Math.sin(t * Math.PI) * (rand() - 0.5) * 0.6;
    const py = by + i * stepLen;
    const pz = bz + 0.5 + leanZ * 0.65 * bend + Math.cos(t * Math.PI) * (rand() - 0.5) * 0.6;
    const idx = nodes.length;
    nodes[idx - 1]!.children.push(idx);
    nodes.push({ pos: [px, py, pz], parent: idx - 1, children: [], flow: 0, radius: 1, isTip: false });
  }

  // 3. Iterative 3D Space Colonization Growth
  const influenceDist = Math.max(5.5, crownR * 1.35);
  const killDist = 1.85;
  const active = new Uint8Array(attractors.length);
  active.fill(1);

  for (let iter = 0; iter < 22; iter++) {
    const influences = new Map<number, [number, number, number, number]>();

    for (let aIdx = 0; aIdx < attractors.length; aIdx++) {
      if (!active[aIdx]) continue;
      const att = attractors[aIdx]!;
      let bestNode = -1;
      let bestDist = influenceDist;

      for (let nIdx = 0; nIdx < nodes.length; nIdx++) {
        const np = nodes[nIdx]!.pos;
        const d = Math.hypot(att[0] - np[0], att[1] - np[1], att[2] - np[2]);
        if (d < bestDist) {
          bestDist = d;
          bestNode = nIdx;
        }
      }

      if (bestDist < killDist) {
        active[aIdx] = 0;
        continue;
      }

      if (bestNode >= 0) {
        const np = nodes[bestNode]!.pos;
        const dir = norm3([att[0] - np[0], att[1] - np[1], att[2] - np[2]]);
        const cur = influences.get(bestNode);
        if (cur) {
          cur[0] += dir[0];
          cur[1] += dir[1];
          cur[2] += dir[2];
          cur[3] += 1;
        } else {
          influences.set(bestNode, [dir[0], dir[1], dir[2], 1]);
        }
      }
    }

    if (influences.size === 0) break;

    let added = 0;
    for (const [nIdx, vec] of influences.entries()) {
      const parentNode = nodes[nIdx]!;
      // Slight upward phototropism (or outward/horizontal bias for pine & cherry)
      const upBias = species === "ancient_pine" ? 0.02 : species === "weeping_willow" ? -0.06 : 0.14;
      const gDir = norm3([vec[0], vec[1] + upBias * vec[3], vec[2]]);
      const newPos: [number, number, number] = [
        parentNode.pos[0] + gDir[0] * stepLen,
        parentNode.pos[1] + gDir[1] * stepLen,
        parentNode.pos[2] + gDir[2] * stepLen,
      ];

      // Prevent duplicate overlapping child nodes
      let tooClose = false;
      for (const childIdx of parentNode.children) {
        const cp = nodes[childIdx]!.pos;
        if (Math.hypot(cp[0] - newPos[0], cp[1] - newPos[1], cp[2] - newPos[2]) < 0.7) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const childIdx = nodes.length;
      parentNode.children.push(childIdx);
      nodes.push({
        pos: newPos,
        parent: nIdx,
        children: [],
        flow: 0,
        radius: 0.5,
        isTip: false,
      });
      added++;
    }

    if (added === 0) break;

    // Cull any attractors newly reached within `killDist`
    for (let aIdx = 0; aIdx < attractors.length; aIdx++) {
      if (!active[aIdx]) continue;
      const att = attractors[aIdx]!;
      for (let nIdx = nodes.length - added; nIdx < nodes.length; nIdx++) {
        const np = nodes[nIdx]!.pos;
        if (Math.hypot(att[0] - np[0], att[1] - np[1], att[2] - np[2]) < killDist) {
          active[aIdx] = 0;
          break;
        }
      }
    }
  }

  // 4. Bottom-Up Leonardo da Vinci Pipe-Model Radius Pass: r^2.3 = sum(r_child^2.3)
  const baseRadiusTarget =
    opts.trunkRadius ??
    (species === "jungle_giant"
      ? 2.2
      : species === "cherry_blossom" || species === "ancient_pine"
        ? 1.45
        : height >= 14
          ? 1.35
          : 0.95);

  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!;
    if (n.children.length === 0) {
      n.isTip = true;
      n.flow = 1.0;
    } else {
      let sum = 0;
      for (const cIdx of n.children) {
        sum += nodes[cIdx]!.flow;
      }
      n.flow = sum;
    }
  }
  const rootFlow = Math.max(1, nodes[0]!.flow);
  const pipeExp = 1 / 2.35;
  for (const n of nodes) {
    const normR = Math.pow(n.flow / rootFlow, pipeExp);
    n.radius = Math.max(0.45, baseRadiusTarget * normR);
  }

  let placedCount = 0;

  // 5. Voxelize Root Flares, Tapered Wood Skeleton & Foliage Pads
  if (opts.addRoots !== false && baseRadiusTarget >= 1.0) {
    const rootCount = species === "jungle_giant" ? 5 : 4;
    for (let r = 0; r < rootCount; r++) {
      const ang = (r / rootCount) * Math.PI * 2 + rand() * 0.5;
      const reach = Math.round(baseRadiusTarget * 1.8 + 1);
      for (let s = 1; s <= reach; s++) {
        const rx = Math.round(bx + Math.cos(ang) * s);
        const rz = Math.round(bz + Math.sin(ang) * s);
        const groundY = Math.floor(terrain.heightAt(rx, rz));
        const topRootY = Math.round(lerp(by + 1.2, groundY, s / reach));
        for (let ry = groundY; ry <= topRootY; ry++) {
          placeLocal(host, rx, ry, rz, woodMat, undefined, element);
          placedCount++;
        }
      }
    }
  }

  // Voxelize tapered branch capsules
  for (let i = 1; i < nodes.length; i++) {
    const child = nodes[i]!;
    const parent = nodes[child.parent]!;
    const steps = Math.max(2, Math.ceil(stepLen * 2.2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = lerp(parent.pos[0], child.pos[0], t);
      const py = lerp(parent.pos[1], child.pos[1], t);
      const pz = lerp(parent.pos[2], child.pos[2], t);
      const rad = lerp(parent.radius, child.radius, t);

      if (rad <= 0.68) {
        placeLocal(host, px, py, pz, woodMat, undefined, element);
        placedCount++;
      } else {
        const cr = Math.ceil(rad);
        for (let dz = -cr; dz <= cr; dz++) {
          for (let dy = -cr; dy <= cr; dy++) {
            for (let dx = -cr; dx <= cr; dx++) {
              if (Math.hypot(dx, dy, dz) <= rad) {
                placeLocal(host, px + dx, py + dy, pz + dz, woodMat, undefined, element);
                placedCount++;
              }
            }
          }
        }
      }
    }
  }

  // Voxelize airy leaf clusters around branch tips & outer twigs
  const padRx = species === "ancient_pine" || species === "cherry_blossom" ? 2.75 : 2.35;
  const padRy = species === "ancient_pine" ? 1.15 : species === "cherry_blossom" ? 1.65 : 1.95;
  const vineMat = host.validateMaterial("vine");

  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (!n.isTip && n.children.length > 1 && n.flow > 3.5) continue;
    if (!n.isTip && rand() > 0.45) continue;

    const cx = Math.round(n.pos[0]);
    const cy = Math.round(n.pos[1]);
    const cz = Math.round(n.pos[2]);
    const irx = Math.ceil(padRx);
    const iry = Math.ceil(padRy);

    for (let dy = -iry; dy <= iry; dy++) {
      for (let dz = -irx; dz <= irx; dz++) {
        for (let dx = -irx; dx <= irx; dx++) {
          const ellip =
            (dx * dx) / (padRx * padRx) +
            (dy * dy) / (padRy * padRy) +
            (dz * dz) / (padRx * padRx);
          if (ellip > 1.0) continue;
          // Organic fBm feathering on outer leaf shell so crowns breathe naturally
          const feather = fbm3D((cx + dx) * 0.42, (cy + dy) * 0.42, (cz + dz) * 0.42, 2, 2.0, 0.5, seed);
          if (ellip > 0.65 && feather < -0.12) continue;

          const lx = cx + dx;
          const ly = cy + dy;
          const lz = cz + dz;
          const existing = getLocalVoxel(host, lx, ly, lz);
          if (existing && !existing.type.includes("leaves")) continue;
          placeLocal(host, lx, ly, lz, leafMat, undefined, element);
          placedCount++;

          // Weeping willow / jungle liana / cherry blossom hanging tendrils
          if (
            dy === -iry &&
            ellip > 0.45 &&
            ((species === "weeping_willow" && rand() < 0.36) ||
              (species === "jungle_giant" && rand() < 0.16) ||
              (species === "cherry_blossom" && rand() < 0.09))
          ) {
            const dropLen =
              species === "weeping_willow"
                ? 3 + Math.floor(rand() * 5)
                : 1 + Math.floor(rand() * 3);
            const dropMat = species === "jungle_giant" ? vineMat : leafMat;
            for (let v = 1; v <= dropLen; v++) {
              if (ly - v <= by + 1) break;
              if (!getLocalVoxel(host, lx, ly - v, lz)) {
                placeLocal(host, lx, ly - v, lz, dropMat, undefined, element);
                placedCount++;
              }
            }
          }
        }
      }
    }
  }

  // Ground cherry blossom pink petals scatter
  if (species === "cherry_blossom" && opts.addGroundPetals !== false) {
    const petalMat = host.validateMaterial("pink_petals");
    const rPetal = Math.ceil(crownR * 1.1);
    for (let dz = -rPetal; dz <= rPetal; dz++) {
      for (let dx = -rPetal; dx <= rPetal; dx++) {
        const dist = Math.hypot(dx - leanX * 0.5, dz - leanZ * 0.5);
        if (dist > rPetal || rand() > 0.22 * (1 - dist / (rPetal + 1))) continue;
        const gx = bx + dx;
        const gz = bz + dz;
        const gy = Math.floor(terrain.heightAt(gx, gz));
        const below = getLocalVoxel(host, gx, gy, gz);
        if (
          below &&
          (below.type.includes("grass_block") ||
            below.type.includes("moss") ||
            below.type.includes("dirt")) &&
          !getLocalVoxel(host, gx, gy + 1, gz)
        ) {
          placeLocal(host, gx, gy + 1, gz, petalMat, undefined, element);
          placedCount++;
        }
      }
    }
  }

  return { placedCount, branchNodes: nodes.length };
}

function buildAlpineSpruce(
  host: VoxelKernelHost,
  base: Vec3,
  height: number,
  crownR: number,
  woodMat: string,
  leafMat: string,
  element: string,
  rand: () => number,
): { placedCount: number; branchNodes: number } {
  const [bx, by, bz] = base;
  let placedCount = 0;
  const trunkTop = by + height - 2;
  for (let y = by; y <= trunkTop; y++) {
    placeLocal(host, bx, y, bz, woodMat, { axis: "y" }, element);
    placedCount++;
  }

  const startY = by + Math.max(2, Math.floor(height * 0.22));
  for (let y = startY; y <= by + height; y++) {
    const t = (y - startY) / Math.max(1, by + height - startY);
    // Alternating whorl tiers tapering gracefully to a needle spire
    const whorl = (y - startY) % 2 === 0 ? 1.0 : 0.65;
    const r = Math.max(0.5, crownR * (1 - t * 0.92) * whorl);
    const cr = Math.ceil(r);
    for (let dz = -cr; dz <= cr; dz++) {
      for (let dx = -cr; dx <= cr; dx++) {
        const d = Math.hypot(dx, dz);
        if (d > r + (rand() - 0.5) * 0.45) continue;
        if (!getLocalVoxel(host, bx + dx, y, bz + dz)) {
          placeLocal(host, bx + dx, y, bz + dz, leafMat, undefined, element);
          placedCount++;
        }
      }
    }
  }
  placeLocal(host, bx, by + height + 1, bz, leafMat, undefined, element);
  placedCount++;
  return { placedCount, branchNodes: trunkTop - by + 1 };
}

// ---------------- 2. Bridson 2D Poisson-Disk Blue-Noise Scatter ----------------

export function scatterPoissonEcosystem(
  host: VoxelKernelHost,
  terrain: TerrainController,
  options: PoissonScatterOptions = {},
): { sampleCount: number; placedCount: number } {
  const box = options.bounds
    ? parseBoundsInput(options.bounds, "flora.scatterPoisson.bounds")
    : { min: [-28, 0, -28] as [number, number, number], max: [28, 40, 28] as [number, number, number] };

  const minX = box.min[0];
  const maxX = box.max[0];
  const minZ = box.min[2];
  const maxZ = box.max[2];
  const spanX = Math.max(2, maxX - minX);
  const spanZ = Math.max(2, maxZ - minZ);

  const r = Math.max(1.5, options.minDist ?? 5.0);
  const maxCount = Math.max(1, Math.floor(options.maxCount ?? 200));
  const seed = Math.floor(options.seed ?? 4242);
  const rand = makePrng(seed);
  const element = options.element?.trim() || "flora";
  const maxSlopeGlobal = options.maxSlope ?? 0.95;

  // Collect occupied building XZ cells to avoid planting trees inside buildings
  const avoidMargin = Math.max(0, Math.floor(options.avoidBuildingsMargin ?? 2));
  const buildingXZ = new Set<string>();
  const off = host.getOffset();
  if (avoidMargin > 0) {
    for (const v of host.getAllWorldVoxels()) {
      const el = host.getWorldVoxelElement(v.x, v.y, v.z) ?? "default";
      if (el === "terrain" || el === "flora" || el === "foundation" || el === "path") continue;
      const lx = v.x - off.x;
      const lz = v.z - off.z;
      for (let dz = -avoidMargin; dz <= avoidMargin; dz++) {
        for (let dx = -avoidMargin; dx <= avoidMargin; dx++) {
          buildingXZ.add(`${lx + dx},${lz + dz}`);
        }
      }
    }
  }

  // Bridson spatial background grid (cell size = r / sqrt(2))
  const cellSize = r / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(spanX / cellSize) + 1);
  const rows = Math.max(1, Math.ceil(spanZ / cellSize) + 1);
  const bgGrid = new Int32Array(cols * rows).fill(-1);
  const samples: Array<[number, number]> = [];
  const activeList: number[] = [];

  const insertSample = (sx: number, sz: number) => {
    const idx = samples.length;
    samples.push([sx, sz]);
    activeList.push(idx);
    const gx = clamp(Math.floor((sx - minX) / cellSize), 0, cols - 1);
    const gz = clamp(Math.floor((sz - minZ) / cellSize), 0, rows - 1);
    bgGrid[gz * cols + gx] = idx;
  };

  insertSample(minX + rand() * spanX, minZ + rand() * spanZ);

  const kTries = 24;
  while (activeList.length > 0 && samples.length < maxCount * 2) {
    const pickIdx = Math.floor(rand() * activeList.length);
    const sIdx = activeList[pickIdx]!;
    const [sx, sz] = samples[sIdx]!;
    let found = false;

    for (let k = 0; k < kTries; k++) {
      const ang = rand() * Math.PI * 2;
      const dist = r * (1 + rand());
      const cx = sx + Math.cos(ang) * dist;
      const cz = sz + Math.sin(ang) * dist;
      if (cx < minX || cx > maxX || cz < minZ || cz > maxZ) continue;

      const gx = Math.floor((cx - minX) / cellSize);
      const gz = Math.floor((cz - minZ) / cellSize);
      let ok = true;
      for (let nz = Math.max(0, gz - 2); nz <= Math.min(rows - 1, gz + 2) && ok; nz++) {
        for (let nx = Math.max(0, gx - 2); nx <= Math.min(cols - 1, gx + 2); nx++) {
          const neighbor = bgGrid[nz * cols + nx]!;
          if (neighbor >= 0) {
            const np = samples[neighbor]!;
            if (Math.hypot(np[0] - cx, np[1] - cz) < r) {
              ok = false;
              break;
            }
          }
        }
      }
      if (ok) {
        insertSample(cx, cz);
        found = true;
        break;
      }
    }

    if (!found) {
      activeList[pickIdx] = activeList[activeList.length - 1]!;
      activeList.pop();
    }
  }

  // Normalize weighted scatter items
  const defaultItems: PoissonScatterItem[] = [
    { kind: "tree", species: "oak", weight: 2 },
    { kind: "bush", block: "azalea_leaves", weight: 3 },
    { kind: "rock", block: "mossy_cobblestone", weight: 1.5 },
    { kind: "wildflower", block: "cornflower", weight: 4 },
    { kind: "grass", block: "short_grass", weight: 6 },
  ];
  const parsedItems: PoissonScatterItem[] =
    options.items && options.items.length > 0
      ? options.items.map((it) =>
          typeof it === "string"
            ? (["oak", "cherry_blossom", "ancient_pine", "weeping_willow", "spruce", "birch", "jungle_giant"] as readonly string[]).includes(it)
              ? { kind: "tree" as const, species: it as TreeSpecies, weight: 1 }
              : { kind: "wildflower" as const, block: it, weight: 1 }
            : it,
        )
      : defaultItems;

  const totalWeight = parsedItems.reduce((acc, it) => acc + Math.max(0.05, it.weight ?? 1), 0);
  const waterLevel = terrain.getWaterLevel();

  let placedSamples = 0;
  let placedCount = 0;

  for (const [fx, fz] of samples) {
    if (placedSamples >= maxCount) break;
    const lx = Math.floor(fx);
    const lz = Math.floor(fz);
    if (buildingXZ.has(`${lx},${lz}`)) continue;

    const groundY = Math.floor(terrain.heightAt(lx, lz));
    if (waterLevel !== null && groundY <= waterLevel) continue;
    const slope = terrain.slopeAt(lx, lz);
    if (slope > maxSlopeGlobal) continue;

    const groundBlock = getLocalVoxel(host, lx, groundY, lz);
    if (groundBlock && groundBlock.type === "minecraft:water") continue;

    // Roulette-wheel select item
    let pick = rand() * totalWeight;
    let chosen = parsedItems[0]!;
    for (const item of parsedItems) {
      pick -= Math.max(0.05, item.weight ?? 1);
      if (pick <= 0) {
        chosen = item;
        break;
      }
    }

    if (chosen.minSlope !== undefined && slope < chosen.minSlope) continue;
    if (chosen.maxSlope !== undefined && slope > chosen.maxSlope) continue;

    const kind = chosen.kind ?? (chosen.species ? "tree" : "wildflower");
    if (kind === "tree") {
      const res = buildSpaceColonizationTree(host, terrain, {
        position: [lx, groundY + 1, lz],
        species: chosen.species ?? "oak",
        seed: Math.floor(rand() * 1_000_000),
        element,
      });
      placedCount += res.placedCount;
    } else if (kind === "bush") {
      const bushLeaf = host.validateMaterial(chosen.block ?? "flowering_azalea_leaves");
      const bushLog = host.validateMaterial("oak_wood");
      placeLocal(host, lx, groundY + 1, lz, bushLog, undefined, element);
      placedCount++;
      for (const [dx, dy, dz] of [
        [0, 2, 0],
        [1, 1, 0],
        [-1, 1, 0],
        [0, 1, 1],
        [0, 1, -1],
      ] as const) {
        if (!getLocalVoxel(host, lx + dx, groundY + dy, lz + dz)) {
          placeLocal(host, lx + dx, groundY + dy, lz + dz, bushLeaf, undefined, element);
          placedCount++;
        }
      }
    } else if (kind === "rock") {
      const rockMat = host.validateMaterial(chosen.block ?? "mossy_cobblestone");
      const rockSlab = resolveSubBlockFamily(rockMat, host.isValidMaterial).slab;
      placeLocal(host, lx, groundY + 1, lz, rockMat, undefined, element);
      placedCount++;
      if (rockSlab && rand() < 0.7) {
        placeLocal(host, lx + 1, groundY + 1, lz, rockSlab, { half: "bottom" }, element);
        placedCount++;
      }
    } else if (kind === "lantern_post") {
      const fenceMat = host.validateMaterial("spruce_fence");
      const lanternMat = host.validateMaterial("lantern");
      placeLocal(host, lx, groundY + 1, lz, fenceMat, undefined, element);
      placeLocal(host, lx, groundY + 2, lz, fenceMat, undefined, element);
      placeLocal(host, lx, groundY + 3, lz, lanternMat, undefined, element);
      placedCount += 3;
    } else {
      const plantMat = host.validateMaterial(
        chosen.block ?? (kind === "grass" ? "short_grass" : "dandelion"),
      );
      if (!getLocalVoxel(host, lx, groundY + 1, lz)) {
        placeLocal(host, lx, groundY + 1, lz, plantMat, undefined, element);
        placedCount++;
      }
    }

    placedSamples++;
  }

  return { sampleCount: placedSamples, placedCount };
}

// ---------------- 3. Architectural Eave & Ledge Overgrowth Draping ----------------

export function drapeArchitecturalVines(
  host: VoxelKernelHost,
  options: DrapeVinesOptions = {},
): { vinesPlaced: number } {
  const snapshot = Array.from(host.getAllWorldVoxels());
  if (snapshot.length === 0) return { vinesPlaced: 0 };

  const filterBox = options.bounds ? parseBoundsInput(options.bounds, "flora.drapeVines.bounds") : null;
  const density = clamp(options.density ?? 0.32, 0.02, 1.0);
  const maxLength = Math.max(1, Math.min(14, Math.floor(options.maxLength ?? 5)));
  const vineMat = host.validateMaterial(options.vineMaterial ?? "vine");
  const leafMat = host.validateMaterial(options.accentLeafMaterial ?? "flowering_azalea_leaves");
  const mossCarpet = host.validateMaterial("moss_carpet");
  const seed = Math.floor(options.seed ?? 8191);
  const rand = makePrng(seed);
  const element = options.element?.trim() || "flora";

  const horizDirs = [
    { dx: 0, dz: 1, facing: "north" as const },
    { dx: 0, dz: -1, facing: "south" as const },
    { dx: 1, dz: 0, facing: "west" as const },
    { dx: -1, dz: 0, facing: "east" as const },
  ];

  let vinesPlaced = 0;

  for (const v of snapshot) {
    if (filterBox) {
      if (
        v.x < filterBox.min[0] ||
        v.x > filterBox.max[0] ||
        v.y < filterBox.min[1] ||
        v.y > filterBox.max[1] ||
        v.z < filterBox.min[2] ||
        v.z > filterBox.max[2]
      ) {
        continue;
      }
    }
    if (options.targetElement) {
      const el = host.getWorldVoxelElement(v.x, v.y, v.z);
      if (el !== options.targetElement && !el?.endsWith(`/${options.targetElement}`)) continue;
    }

    if (
      v.type === "minecraft:water" ||
      v.type.includes("glass") ||
      v.type.includes("door") ||
      v.type.includes("lantern") ||
      v.type.includes("vine")
    ) {
      continue;
    }

    // Coherent fBm patch mask so vines grow in lush organic clusters rather than uniform static noise
    const patch = fbm3D(v.x * 0.14, v.y * 0.14, v.z * 0.14, 3, 2.0, 0.5, seed) * 0.5 + 0.5;
    if (patch < 1 - density || rand() > 0.65) continue;

    // Optional moss carpet on flat exposed roof/wall ledges
    if (options.addMossCaps !== false && !host.getWorldVoxel(v.x, v.y + 1, v.z) && rand() < 0.25) {
      if (!v.type.endsWith("_stairs") && !v.type.endsWith("_slab")) {
        host.placeWorld(v.x, v.y + 1, v.z, mossCarpet, undefined, element);
        vinesPlaced++;
      }
    }

    // Check exposed overhang / horizontal side faces with air dropping below
    for (const dir of horizDirs) {
      const sx = v.x + dir.dx;
      const sz = v.z + dir.dz;
      if (host.getWorldVoxel(sx, v.y, sz) || host.getWorldVoxel(sx, v.y - 1, sz)) continue;
      if (rand() > 0.55) continue;

      const len = 1 + Math.floor(rand() * maxLength);
      for (let drop = 0; drop < len; drop++) {
        const ty = v.y - drop;
        if (host.getWorldVoxel(sx, ty, sz)) break;
        // Stop 1 block above solid floor/walkway
        if (drop > 0 && host.getWorldVoxel(sx, ty - 1, sz)) break;
        const useLeafHead = drop === 0 && rand() < 0.35;
        host.placeWorld(
          sx,
          ty,
          sz,
          useLeafHead ? leafMat : vineMat,
          useLeafHead ? undefined : { facing: dir.facing },
          element,
        );
        vinesPlaced++;
      }
      break;
    }
  }

  return { vinesPlaced };
}

// ---------------- 4. Geodesic Slope-Penalized A* Path & Arched Bridge ----------------

export function buildGeodesicPath(
  host: VoxelKernelHost,
  terrain: TerrainController,
  fromOrOpts: GeodesicPathOptions | Vec3Input,
  maybeTo?: Vec3Input,
  maybeOpts: Omit<GeodesicPathOptions, "from" | "to"> = {},
): { placedCount: number; bridgeBlocks: number; pathLength: number } {
  const opts: GeodesicPathOptions = isVec3Candidate(fromOrOpts)
    ? { ...maybeOpts, from: fromOrOpts, ...(maybeTo ? { to: maybeTo } : {}) }
    : fromOrOpts;

  let goals: [number, number, number][];
  if (opts.waypoints && opts.waypoints.length >= 2) {
    goals = opts.waypoints.map(toVec3);
  } else if (opts.from && opts.to) {
    goals = [toVec3(opts.from), toVec3(opts.to)];
  } else {
    throw new Error("flora.buildPath() requires `{ from, to }`, `(from, to, opts)`, or `{ waypoints }`.");
  }

  const halfWidth = Math.max(0.6, opts.width ?? 1.6);
  const slopePenalty = Math.max(0, opts.slopePenalty ?? 11.0);
  const rawPalette = opts.palette ?? [
    "cobblestone",
    "andesite",
    "stone_bricks",
    "mossy_cobblestone",
    "gravel",
  ];
  const palette = rawPalette.map((m) => host.validateMaterial(m));
  const bridgeMat = host.validateMaterial(opts.bridgeMaterial ?? "spruce_planks");
  const bridgeFamily = resolveSubBlockFamily(bridgeMat, host.isValidMaterial);
  const railMat = host.validateMaterial(opts.bridgeRailingMaterial ?? "spruce_fence");
  const fitSlabs = opts.fitSlabs !== false;
  const seed = Math.floor(opts.seed ?? 9001);
  const element = opts.element?.trim() || "path";
  const waterLevel = terrain.getWaterLevel();

  // Route each consecutive pair via 8-connected slope-penalized A* on 2-block coarse grid
  const stepGrid = 2;
  const fullControlPoints: [number, number, number][] = [];

  for (let seg = 0; seg < goals.length - 1; seg++) {
    const start = goals[seg]!;
    const end = goals[seg + 1]!;
    const routed = routeSlopePenalizedAStar(
      terrain,
      [start[0], start[2]],
      [end[0], end[2]],
      stepGrid,
      slopePenalty,
      waterLevel,
    );
    for (let i = seg === 0 ? 0 : 1; i < routed.length; i++) {
      const [px, pz] = routed[i]!;
      const gh = terrain.heightAt(px, pz);
      const y = waterLevel !== null && gh < waterLevel ? waterLevel + 1 : gh;
      fullControlPoints.push([px, y, pz]);
    }
  }

  // Resample smooth Centripetal Catmull-Rom curve
  let approxLen = 0;
  for (let i = 1; i < fullControlPoints.length; i++) {
    const a = fullControlPoints[i - 1]!;
    const b = fullControlPoints[i]!;
    approxLen += Math.hypot(b[0] - a[0], b[2] - a[2]);
  }
  const samples = computeSplineRMF(fullControlPoints, {
    stepSize: 0.45,
  });

  // Detect contiguous water spans along `samples` to arch bridge decks smoothly!
  const isWaterSample = samples.map((s) => {
    if (waterLevel === null) return false;
    return terrain.heightAt(s.pos[0], s.pos[2]) < waterLevel - 0.2;
  });

  const bridgeArchLift = new Float32Array(samples.length);
  let idx = 0;
  while (idx < samples.length) {
    if (!isWaterSample[idx]) {
      idx++;
      continue;
    }
    const spanStart = idx;
    while (idx < samples.length && isWaterSample[idx]) idx++;
    const spanEnd = idx - 1;
    const spanLen = Math.max(1, spanEnd - spanStart + 1);
    const maxLift = Math.min(4.5, Math.max(1.5, spanLen * 0.08));
    for (let k = spanStart; k <= spanEnd; k++) {
      const u = (k - spanStart + 0.5) / spanLen;
      // Parabolic arch: 4 * u * (1 - u)
      bridgeArchLift[k] = maxLift * 4 * u * (1 - u);
    }
  }

  let placedCount = 0;
  let bridgeBlocks = 0;
  const ceilW = Math.ceil(halfWidth) + 1;
  const visitedXZ = new Set<string>();

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const cx = s.pos[0];
    const cz = s.pos[2];
    const overWater = isWaterSample[i]!;

    if (overWater && waterLevel !== null) {
      // Parabolic arched bridge deck + side railings
      const deckH = waterLevel + 1 + bridgeArchLift[i]!;
      const deckY = Math.floor(deckH);
      const frac = deckH - deckY;
      // Tangent lateral normal in XZ
      const tx = s.tangent[0];
      const tz = s.tangent[2];
      const tLen = Math.hypot(tx, tz) || 1;
      const rx = -tz / tLen;
      const rz = tx / tLen;

      const bridgeHalfW = Math.max(1, Math.round(halfWidth));
      for (let w = -bridgeHalfW - 1; w <= bridgeHalfW + 1; w++) {
        const bx = Math.round(cx + rx * w);
        const bz = Math.round(cz + rz * w);
        const isRail = Math.abs(w) === bridgeHalfW + 1;
        if (isRail) {
          placeLocal(host, bx, deckY + 1, bz, railMat, undefined, element);
          placedCount++;
          bridgeBlocks++;
          if (i % 14 === 0) {
            placeLocal(host, bx, deckY + 2, bz, host.validateMaterial("lantern"), undefined, element);
            placedCount++;
          }
        } else {
          if (fitSlabs && bridgeFamily.slab) {
            placeLocal(host, bx, deckY, bz, bridgeMat, undefined, element);
            if (frac >= 0.5) {
              placeLocal(host, bx, deckY + 1, bz, bridgeFamily.slab, { half: "bottom" }, element);
            }
          } else {
            placeLocal(host, bx, deckY, bz, bridgeMat, undefined, element);
          }
          placedCount++;
          bridgeBlocks++;
        }
      }
      continue;
    }

    // Overland contoured stone path mosaic
    for (let dz = -ceilW; dz <= ceilW; dz++) {
      for (let dx = -ceilW; dx <= ceilW; dx++) {
        const px = Math.round(cx) + dx;
        const pz = Math.round(cz) + dz;
        const dist = Math.hypot(px + 0.5 - cx, pz + 0.5 - cz);
        // Organic ragged path border modulation
        const edgeJitter = fbm3D(px * 0.25, 0, pz * 0.25, 2, 2.0, 0.5, seed) * 0.35;
        if (dist > halfWidth + edgeJitter) continue;

        const key = `${px},${pz}`;
        if (visitedXZ.has(key)) continue;
        visitedXZ.add(key);

        const gh = terrain.heightAt(px, pz);
        const gy = Math.floor(gh);
        const frac = gh - gy;

        // Clear tall grass/flowers above path
        const above = getLocalVoxel(host, px, gy + 1, pz);
        if (
          above &&
          (above.type.includes("grass") ||
            above.type.includes("fern") ||
            above.type.includes("tulip") ||
            above.type.includes("dandelion") ||
            above.type.includes("petals"))
        ) {
          placeLocal(host, px, gy + 1, pz, "minecraft:air");
        }

        const nVal = fbm3D(px * 0.28, gy * 0.2, pz * 0.28, 2, 2.0, 0.5, seed + 37) * 0.5 + 0.5;
        const matIdx = clamp(Math.floor(nVal * palette.length), 0, palette.length - 1);
        const pathMat = palette[matIdx]!;
        placeLocal(host, px, gy, pz, pathMat, undefined, element);
        placedCount++;

        if (fitSlabs && frac >= 0.52) {
          const fam = resolveSubBlockFamily(pathMat, host.isValidMaterial);
          if (fam.slab) {
            placeLocal(host, px, gy + 1, pz, fam.slab, { half: "bottom" }, element);
            placedCount++;
          }
        }
      }
    }

    // Optional roadside lantern bollards
    const spacing = Math.max(8, Math.floor(opts.lanternSpacing ?? 18));
    if (opts.addLanterns && i > 0 && i < samples.length - 1 && i % spacing === 0) {
      const tx = s.tangent[0];
      const tz = s.tangent[2];
      const tLen = Math.hypot(tx, tz) || 1;
      const lx = Math.round(cx + (-tz / tLen) * (halfWidth + 1.5));
      const lz = Math.round(cz + (tx / tLen) * (halfWidth + 1.5));
      const ly = Math.floor(terrain.heightAt(lx, lz));
      if (waterLevel === null || ly > waterLevel) {
        const postFence = host.validateMaterial("spruce_fence");
        placeLocal(host, lx, ly + 1, lz, postFence, undefined, element);
        placeLocal(host, lx, ly + 2, lz, postFence, undefined, element);
        placeLocal(host, lx, ly + 3, lz, host.validateMaterial("lantern"), undefined, element);
        placedCount += 3;
      }
    }
  }

  return {
    placedCount,
    bridgeBlocks,
    pathLength: Math.round(approxLen),
  };
}

function routeSlopePenalizedAStar(
  terrain: TerrainController,
  start: readonly [number, number],
  goal: readonly [number, number],
  step: number,
  slopePenalty: number,
  waterLevel: number | null,
): Array<[number, number]> {
  const sx = Math.round(start[0] / step) * step;
  const sz = Math.round(start[1] / step) * step;
  const gx = Math.round(goal[0] / step) * step;
  const gz = Math.round(goal[1] / step) * step;

  const pad = Math.max(20, Math.round(Math.hypot(gx - sx, gz - sz) * 0.45));
  const minX = Math.min(sx, gx) - pad;
  const maxX = Math.max(sx, gx) + pad;
  const minZ = Math.min(sz, gz) - pad;
  const maxZ = Math.max(sz, gz) + pad;

  const keyOf = (x: number, z: number) => `${x},${z}`;
  const gScore = new Map<string, number>();
  const parent = new Map<string, string>();
  const coords = new Map<string, [number, number]>();
  const closed = new Set<string>();

  // Lightweight binary min-heap for fast A* open set
  const heap: Array<{ key: string; f: number }> = [];
  const pushHeap = (key: string, f: number) => {
    heap.push({ key, f });
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.f <= heap[i]!.f) break;
      const tmp = heap[p]!;
      heap[p] = heap[i]!;
      heap[i] = tmp;
      i = p;
    }
  };
  const popHeap = (): { key: string; f: number } | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < heap.length && heap[l]!.f < heap[smallest]!.f) smallest = l;
        if (r < heap.length && heap[r]!.f < heap[smallest]!.f) smallest = r;
        if (smallest === i) break;
        const tmp = heap[i]!;
        heap[i] = heap[smallest]!;
        heap[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  };

  const startKey = keyOf(sx, sz);
  const goalKey = keyOf(gx, gz);
  gScore.set(startKey, 0);
  coords.set(startKey, [sx, sz]);
  pushHeap(startKey, Math.hypot(gx - sx, gz - sz));

  const dirs: readonly [number, number, number][] = [
    [step, 0, step],
    [-step, 0, step],
    [0, step, step],
    [0, -step, step],
    [step, step, step * Math.SQRT2],
    [step, -step, step * Math.SQRT2],
    [-step, step, step * Math.SQRT2],
    [-step, -step, step * Math.SQRT2],
  ];

  let expansions = 0;
  let bestFallbackKey = startKey;
  let bestFallbackDist = Math.hypot(gx - sx, gz - sz);

  while (heap.length > 0 && expansions < 6000) {
    const cur = popHeap()!;
    if (closed.has(cur.key)) continue;
    if (cur.key === goalKey) {
      bestFallbackKey = goalKey;
      break;
    }
    closed.add(cur.key);
    expansions++;

    const [cx, cz] = coords.get(cur.key)!;
    const curH = terrain.heightAt(cx, cz);
    const curG = gScore.get(cur.key)!;

    const remDist = Math.hypot(gx - cx, gz - cz);
    if (remDist < bestFallbackDist) {
      bestFallbackDist = remDist;
      bestFallbackKey = cur.key;
    }

    for (const [dx, dz, baseDist] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
      const nKey = keyOf(nx, nz);
      if (closed.has(nKey)) continue;

      const nextH = terrain.heightAt(nx, nz);
      const slopeGrade = Math.abs(nextH - curH) / baseDist;
      const waterCost = waterLevel !== null && nextH < waterLevel ? 2.8 : 0;
      const stepCost = baseDist * (1 + slopePenalty * slopeGrade * slopeGrade + waterCost);
      const tentativeG = curG + stepCost;

      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, tentativeG);
        parent.set(nKey, cur.key);
        coords.set(nKey, [nx, nz]);
        pushHeap(nKey, tentativeG + Math.hypot(gx - nx, gz - nz));
      }
    }
  }

  // Reconstruct waypoint chain and downsample slightly so spline control points curve cleanly
  const rawChain: Array<[number, number]> = [];
  let trace: string | undefined = bestFallbackKey;
  while (trace) {
    rawChain.push(coords.get(trace)!);
    trace = parent.get(trace);
  }
  rawChain.reverse();
  rawChain[0] = [start[0], start[1]];
  if (bestFallbackKey === goalKey) {
    rawChain[rawChain.length - 1] = [goal[0], goal[1]];
  } else {
    rawChain.push([goal[0], goal[1]]);
  }

  if (rawChain.length <= 4) return rawChain;
  const controlPts: Array<[number, number]> = [rawChain[0]!];
  for (let i = 2; i < rawChain.length - 1; i += 2) {
    controlPts.push(rawChain[i]!);
  }
  controlPts.push(rawChain[rawChain.length - 1]!);
  return controlPts;
}

export type FloraNamespace = {
  readonly species: readonly TreeSpecies[];
  readonly tree: (
    posOrOpts: TreeOptions | Vec3Input,
    maybeOpts?: Omit<TreeOptions, "position">,
  ) => { placedCount: number; branchNodes: number };
  readonly scatterPoisson: (
    options?: PoissonScatterOptions,
  ) => { sampleCount: number; placedCount: number };
  readonly drapeVines: (options?: DrapeVinesOptions) => { vinesPlaced: number };
  readonly buildPath: (
    fromOrOpts: GeodesicPathOptions | Vec3Input,
    maybeTo?: Vec3Input,
    maybeOpts?: Omit<GeodesicPathOptions, "from" | "to">,
  ) => { placedCount: number; bridgeBlocks: number; pathLength: number };
};

export function createFloraNamespace(
  host: VoxelKernelHost,
  terrain: TerrainController,
): FloraNamespace {
  return Object.freeze({
    species: Object.freeze([
      "oak",
      "cherry_blossom",
      "ancient_pine",
      "weeping_willow",
      "spruce",
      "birch",
      "jungle_giant",
    ] as const),
    tree: (posOrOpts, maybeOpts) =>
      buildSpaceColonizationTree(host, terrain, posOrOpts, maybeOpts),
    scatterPoisson: (options) => scatterPoissonEcosystem(host, terrain, options),
    drapeVines: (options) => drapeArchitecturalVines(host, options),
    buildPath: (fromOrOpts, maybeTo, maybeOpts) =>
      buildGeodesicPath(host, terrain, fromOrOpts, maybeTo, maybeOpts),
  });
}
