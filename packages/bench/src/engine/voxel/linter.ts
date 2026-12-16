import type { BoundingBox, VoxelSceneEntry } from "../shared/voxel.ts";

export type FloatingClusterIssue = {
  readonly voxelCount: number;
  readonly bbox: BoundingBox;
  readonly sampleBlock: string;
  readonly sampleElement: string;
};

export type RoofLeakIssue = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

export type DoorClearanceIssue = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: string;
  readonly reason: string;
};

export type StairHeadroomIssue = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly blockedAtY: number;
  readonly blockedBy: string;
};

export type VoxelLintOptions = {
  /** Element substrings allowed to float intentionally (e.g. clouds, floating islands). */
  readonly allowFloatingElements?: ReadonlyArray<string>;
  readonly maxIssuesPerCategory?: number;
};

export type VoxelLintReport = {
  readonly passed: boolean;
  readonly totalVoxels: number;
  readonly groundedVoxels: number;
  readonly floatingVoxelCount: number;
  readonly floatingClusters: ReadonlyArray<FloatingClusterIssue>;
  readonly roofLeakCount: number;
  readonly roofLeaks: ReadonlyArray<RoofLeakIssue>;
  readonly doorIssues: ReadonlyArray<DoorClearanceIssue>;
  readonly stairHeadroomIssues: ReadonlyArray<StairHeadroomIssue>;
  readonly walkableFloorCells: number;
  readonly unreachableDoors: ReadonlyArray< readonly [number, number, number] >;
  readonly summary: string;
};

export type VoxelSliceAxis = "y" | "x" | "z";

export type VoxelSliceOptions = {
  /** Slice normal axis: `"y"` = horizontal floor plan at `coord`, `"x"` / `"z"` = vertical cross-section (default `"y"`). */
  readonly axis?: VoxelSliceAxis;
  /** Coordinate along `axis` (defaults to `minY + 1` for `"y"`, or center X/Z for cross-sections). */
  readonly coord?: number;
  /** Maximum grid dimension before integer stride downsampling kicks in (default 64). */
  readonly maxGridSize?: number;
};

export type VoxelSlice2DResult = {
  readonly axis: VoxelSliceAxis;
  readonly coord: number;
  readonly stride: number;
  readonly horizontalAxis: "x" | "z";
  readonly verticalAxis: "z" | "y";
  readonly rangeH: readonly [number, number];
  readonly rangeV: readonly [number, number];
  readonly grid: string;
  readonly legend: Readonly<Record<string, string>>;
};

function key3(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function bareId(type: string): string {
  return type.startsWith("minecraft:") ? type.slice("minecraft:".length) : type;
}

function isPassableForPlayer(entry: VoxelSceneEntry | undefined): boolean {
  if (!entry) return true;
  const b = bareId(entry.type);
  if (
    b === "air" ||
    b === "short_grass" ||
    b === "tall_grass" ||
    b === "fern" ||
    b === "large_fern" ||
    b === "pink_petals" ||
    b === "torch" ||
    b.endsWith("_torch") ||
    b.endsWith("_carpet") ||
    b.endsWith("_pressure_plate") ||
    b.endsWith("_button") ||
    b.endsWith("_sign") ||
    b.endsWith("_banner") ||
    b === "vine" ||
    b === "glow_lichen" ||
    b.endsWith("_door")
  ) {
    return true;
  }
  return false;
}

function isSolidWalkSupport(entry: VoxelSceneEntry | undefined): boolean {
  if (!entry) return false;
  const b = bareId(entry.type);
  if (b === "water" || b === "lava") return false;
  return !isPassableForPlayer(entry);
}

const DEFAULT_FLOATING_EXEMPT = ["cloud", "floating", "airship", "star", "halo", "magic"];

/**
 * Run topological & architectural diagnostics across a voxel scene:
 * 1. 26-neighbor 3D Connected Components for ungrounded floating blocks/clusters
 * 2. Indoor room detection + vertical Sky-Raycast for roof / ceiling holes
 * 3. Player-hitbox (`0.6x1.8`, step `1.0`) doorway clearance, stair headroom, and 3D walkability BFS
 */
export function lintVoxelScene(
  entries: readonly VoxelSceneEntry[],
  options: VoxelLintOptions = {},
): VoxelLintReport {
  if (entries.length === 0) {
    return {
      passed: true,
      totalVoxels: 0,
      groundedVoxels: 0,
      floatingVoxelCount: 0,
      floatingClusters: [],
      roofLeakCount: 0,
      roofLeaks: [],
      doorIssues: [],
      stairHeadroomIssues: [],
      walkableFloorCells: 0,
      unreachableDoors: [],
      summary: "Empty scene (0 voxels).",
    };
  }

  const maxIssues = Math.max(3, Math.floor(options.maxIssuesPerCategory ?? 12));
  const exemptTokens = [
    ...DEFAULT_FLOATING_EXEMPT,
    ...(options.allowFloatingElements ?? []).map((s) => s.toLowerCase()),
  ];

  const voxelMap = new Map<string, VoxelSceneEntry>();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const e of entries) {
    const x = Math.floor(e.x);
    const y = Math.floor(e.y);
    const z = Math.floor(e.z);
    if (e.type === "minecraft:air") continue;
    voxelMap.set(key3(x, y, z), { ...e, x, y, z });
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const allEntries = Array.from(voxelMap.values());
  const totalVoxels = allEntries.length;

  // ---------------- 1. 26-Neighbor Connected Components Floating Check ----------------
  const grounded = new Set<string>();
  const queue: VoxelSceneEntry[] = [];

  for (const e of allEntries) {
    const elLower = (e.element || "").toLowerCase();
    const isExempt = exemptTokens.some((tok) => elLower.includes(tok));
    if (e.y === minY || isExempt) {
      const k = key3(e.x, e.y, e.z);
      grounded.add(k);
      queue.push(e);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const nk = key3(cur.x + dx, cur.y + dy, cur.z + dz);
          if (grounded.has(nk)) continue;
          const neighbor = voxelMap.get(nk);
          if (neighbor) {
            grounded.add(nk);
            queue.push(neighbor);
          }
        }
      }
    }
  }

  const visitedFloating = new Set<string>();
  const rawClusters: FloatingClusterIssue[] = [];
  let floatingVoxelCount = 0;

  for (const e of allEntries) {
    const startKey = key3(e.x, e.y, e.z);
    if (grounded.has(startKey) || visitedFloating.has(startKey)) continue;

    visitedFloating.add(startKey);
    const cQueue: VoxelSceneEntry[] = [e];
    let cHead = 0;
    let cMinX = e.x;
    let cMinY = e.y;
    let cMinZ = e.z;
    let cMaxX = e.x;
    let cMaxY = e.y;
    let cMaxZ = e.z;

    while (cHead < cQueue.length) {
      const cur = cQueue[cHead++]!;
      if (cur.x < cMinX) cMinX = cur.x;
      if (cur.y < cMinY) cMinY = cur.y;
      if (cur.z < cMinZ) cMinZ = cur.z;
      if (cur.x > cMaxX) cMaxX = cur.x;
      if (cur.y > cMaxY) cMaxY = cur.y;
      if (cur.z > cMaxZ) cMaxZ = cur.z;

      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            const nk = key3(cur.x + dx, cur.y + dy, cur.z + dz);
            if (grounded.has(nk) || visitedFloating.has(nk)) continue;
            const nb = voxelMap.get(nk);
            if (nb) {
              visitedFloating.add(nk);
              cQueue.push(nb);
            }
          }
        }
      }
    }

    floatingVoxelCount += cQueue.length;
    rawClusters.push({
      voxelCount: cQueue.length,
      bbox: { min: [cMinX, cMinY, cMinZ], max: [cMaxX, cMaxY, cMaxZ] },
      sampleBlock: e.type,
      sampleElement: e.element,
    });
  }
  rawClusters.sort((a, b) => b.voxelCount - a.voxelCount);

  // ---------------- 2. Doorway Clearance & Stair Headroom Checks ----------------
  const doorIssues: DoorClearanceIssue[] = [];
  const stairHeadroomIssues: StairHeadroomIssue[] = [];
  const bottomDoors: VoxelSceneEntry[] = [];

  for (const e of allEntries) {
    const b = bareId(e.type);
    const elLower = (e.element || "").toLowerCase();

    if (b.endsWith("_door") && !b.includes("trapdoor") && (e.state?.half ?? "bottom") === "bottom") {
      bottomDoors.push(e);
      const facing = e.state?.facing ?? "south";
      const [nx, nz] =
        facing === "north"
          ? [0, -1]
          : facing === "south"
            ? [0, 1]
            : facing === "east"
              ? [1, 0]
              : [-1, 0];

      const frontBlocked =
        !isPassableForPlayer(voxelMap.get(key3(e.x + nx, e.y, e.z + nz))) ||
        !isPassableForPlayer(voxelMap.get(key3(e.x + nx, e.y + 1, e.z + nz)));
      const backBlocked =
        !isPassableForPlayer(voxelMap.get(key3(e.x - nx, e.y, e.z - nz))) ||
        !isPassableForPlayer(voxelMap.get(key3(e.x - nx, e.y + 1, e.z - nz)));

      if ((frontBlocked || backBlocked) && doorIssues.length < maxIssues) {
        doorIssues.push({
          x: e.x,
          y: e.y,
          z: e.z,
          facing,
          reason:
            frontBlocked && backBlocked
              ? "Both sides of doorway are obstructed"
              : frontBlocked
                ? "Exterior side of doorway is obstructed"
                : "Interior side of doorway is obstructed",
        });
      }
    }

    // Check walkable interior staircases (skip roofs, window sills, upside-down soffit stairs, furniture chairs)
    if (
      b.endsWith("_stairs") &&
      (e.state?.half ?? "bottom") === "bottom" &&
      !elLower.includes("roof") &&
      !elLower.includes("facade") &&
      !elLower.includes("window") &&
      !elLower.includes("plinth") &&
      (elLower.includes("stair") || elLower.includes("interior") || elLower === "default")
    ) {
      // Only check if adjacent to another stair at y+1 or y-1 (confirming it's an actual staircase run!)
      let isStairRun = false;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const up = voxelMap.get(key3(e.x + dx, e.y + 1, e.z + dz));
        const dn = voxelMap.get(key3(e.x + dx, e.y - 1, e.z + dz));
        if (
          (up && bareId(up.type).endsWith("_stairs")) ||
          (dn && bareId(dn.type).endsWith("_stairs"))
        ) {
          isStairRun = true;
          break;
        }
      }
      if (isStairRun && stairHeadroomIssues.length < maxIssues) {
        const h1 = voxelMap.get(key3(e.x, e.y + 1, e.z));
        const h2 = voxelMap.get(key3(e.x, e.y + 2, e.z));
        if (!isPassableForPlayer(h1)) {
          stairHeadroomIssues.push({
            x: e.x,
            y: e.y,
            z: e.z,
            blockedAtY: e.y + 1,
            blockedBy: h1!.type,
          });
        } else if (!isPassableForPlayer(h2)) {
          stairHeadroomIssues.push({
            x: e.x,
            y: e.y,
            z: e.z,
            blockedAtY: e.y + 2,
            blockedBy: h2!.type,
          });
        }
      }
    }
  }

  // ---------------- 3. Sky-Raycast Indoor Roof-Leak Detector ----------------
  // Precompute highest solid non-foliage block `(x, z) -> topY`
  const columnTopY = new Map<string, number>();
  for (const e of allEntries) {
    const b = bareId(e.type);
    if (b.includes("leaves") || b === "vine") continue;
    const xz = `${e.x},${e.z}`;
    const prev = columnTopY.get(xz);
    if (prev === undefined || e.y > prev) columnTopY.set(xz, e.y);
  }

  const roofLeaks: RoofLeakIssue[] = [];
  let roofLeakCount = 0;

  // Test interior rooms seeded around doors or enclosed floors (bounded to keep check O(N) < 10ms)
  const maxWallScan = 16;
  const hasWallInDir = (sx: number, sy: number, sz: number, dx: number, dz: number): boolean => {
    for (let step = 1; step <= maxWallScan; step++) {
      const hit = voxelMap.get(key3(sx + dx * step, sy, sz + dz * step));
      if (hit) {
        const el = (hit.element || "").toLowerCase();
        if (!el.includes("terrain") && !el.includes("flora") && !el.includes("path")) {
          return true;
        }
      }
    }
    return false;
  };

  for (const e of allEntries) {
    const el = (e.element || "").toLowerCase();
    if (el.includes("terrain") || el.includes("flora") || el.includes("roof") || el.includes("path")) {
      continue;
    }
    if (!isSolidWalkSupport(e)) continue;
    // Candidate indoor floor cell: air at y+1 and y+2, exposed directly to sky (`columnTopY === e.y`)
    const xz = `${e.x},${e.z}`;
    if (columnTopY.get(xz) !== e.y) continue;
    if (voxelMap.has(key3(e.x, e.y + 1, e.z)) || voxelMap.has(key3(e.x, e.y + 2, e.z))) continue;

    // Check if enclosed on all 4 horizontal sides at eye/wall level `e.y + 2`
    const wy = e.y + 2;
    if (
      hasWallInDir(e.x, wy, e.z, 1, 0) &&
      hasWallInDir(e.x, wy, e.z, -1, 0) &&
      hasWallInDir(e.x, wy, e.z, 0, 1) &&
      hasWallInDir(e.x, wy, e.z, 0, -1)
    ) {
      roofLeakCount++;
      if (roofLeaks.length < maxIssues) {
        roofLeaks.push({ x: e.x, y: e.y + 1, z: e.z });
      }
    }
  }

  // ---------------- 4. 3D Player-Hitbox Walkability BFS ----------------
  const canStandAt = (x: number, y: number, z: number): boolean => {
    const floor = voxelMap.get(key3(x, y - 1, z));
    if (!isSolidWalkSupport(floor)) return false;
    const feet = voxelMap.get(key3(x, y, z));
    const head = voxelMap.get(key3(x, y + 1, z));
    return isPassableForPlayer(feet) && isPassableForPlayer(head);
  };

  const visitedWalk = new Set<string>();
  const walkQueue: Array<readonly [number, number, number]> = [];

  // Seed walkability from perimeter ground cells and exterior ground-level doors
  let lowestDoorY = Infinity;
  for (const d of bottomDoors) {
    if (d.y < lowestDoorY) lowestDoorY = d.y;
  }
  for (const d of bottomDoors) {
    if (d.y <= lowestDoorY + 2 && canStandAt(d.x, d.y, d.z)) {
      const wk = key3(d.x, d.y, d.z);
      visitedWalk.add(wk);
      walkQueue.push([d.x, d.y, d.z]);
    }
  }
  if (walkQueue.length === 0) {
    // Seed from lowest walkable floor blocks
    for (const e of allEntries) {
      if (e.y <= minY + 2 && canStandAt(e.x, e.y + 1, e.z)) {
        const wk = key3(e.x, e.y + 1, e.z);
        visitedWalk.add(wk);
        walkQueue.push([e.x, e.y + 1, e.z]);
        if (walkQueue.length >= 24) break;
      }
    }
  }

  let wHead = 0;
  const maxWalkNodes = 15_000;
  while (wHead < walkQueue.length && visitedWalk.size < maxWalkNodes) {
    const [cx, cy, cz] = walkQueue[wHead++]!;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const nz = cz + dz;
      for (const dy of [0, 1, -1, -2] as const) {
        const ny = cy + dy;
        // Jumping up 1 block requires headroom `cy + 2` at current cell
        if (dy === 1 && !isPassableForPlayer(voxelMap.get(key3(cx, cy + 2, cz)))) continue;
        // Stepping down requires headroom at `(nx, cy + 1, nz)`
        if (dy < 0 && !isPassableForPlayer(voxelMap.get(key3(nx, cy + 1, nz)))) continue;
        const nk = key3(nx, ny, nz);
        if (visitedWalk.has(nk)) continue;
        if (canStandAt(nx, ny, nz)) {
          visitedWalk.add(nk);
          walkQueue.push([nx, ny, nz]);
          break;
        }
      }
    }
  }

  const unreachableDoors: Array<readonly [number, number, number]> = [];
  for (const d of bottomDoors) {
    if (!visitedWalk.has(key3(d.x, d.y, d.z)) && unreachableDoors.length < maxIssues) {
      unreachableDoors.push([d.x, d.y, d.z]);
    }
  }

  const passed =
    floatingVoxelCount === 0 &&
    roofLeakCount === 0 &&
    doorIssues.length === 0 &&
    stairHeadroomIssues.length === 0 &&
    unreachableDoors.length === 0;

  const summaryParts: string[] = [];
  if (passed) {
    summaryParts.push(
      `PASS: All ${totalVoxels} blocks grounded, 0 roof leaks, 0 obstructed doors/stairs (${visitedWalk.size} walkable cells).`,
    );
  } else {
    if (floatingVoxelCount > 0) {
      summaryParts.push(
        `${floatingVoxelCount} floating blocks across ${rawClusters.length} cluster(s)`,
      );
    }
    if (roofLeakCount > 0) {
      summaryParts.push(`${roofLeakCount} indoor sky/roof leak cell(s)`);
    }
    if (doorIssues.length > 0) {
      summaryParts.push(`${doorIssues.length} obstructed door(s)`);
    }
    if (stairHeadroomIssues.length > 0) {
      summaryParts.push(`${stairHeadroomIssues.length} stair step(s) missing headroom`);
    }
    if (unreachableDoors.length > 0) {
      summaryParts.push(`${unreachableDoors.length} unreachable upper/interior door(s)`);
    }
  }

  return {
    passed,
    totalVoxels,
    groundedVoxels: grounded.size,
    floatingVoxelCount,
    floatingClusters: rawClusters.slice(0, maxIssues),
    roofLeakCount,
    roofLeaks,
    doorIssues,
    stairHeadroomIssues,
    walkableFloorCells: visitedWalk.size,
    unreachableDoors,
    summary: summaryParts.join("; "),
  };
}

// ---------------- 2D Coordinate-Labeled Floor & Cross-Section Slice Renderer ----------------

function classifySymbol(entry: VoxelSceneEntry | undefined): {
  readonly sym: string;
  readonly label: string;
} {
  if (!entry) return { sym: ".", label: "air" };
  const b = bareId(entry.type);
  if (b === "water" || b === "lava") return { sym: "~", label: b };
  if (b.endsWith("_door") && !b.includes("trapdoor")) return { sym: "D", label: "door" };
  if (b.includes("glass")) return { sym: "G", label: "glass" };
  if (b.endsWith("_stairs")) {
    const f = entry.state?.facing;
    const sym = f === "north" ? "^" : f === "south" ? "v" : f === "east" ? ">" : f === "west" ? "<" : "S";
    return { sym, label: "stairs" };
  }
  if (b.endsWith("_slab")) return { sym: "=", label: "slab" };
  if (
    b === "lantern" ||
    b.endsWith("_lantern") ||
    b === "torch" ||
    b.endsWith("_torch") ||
    b === "glowstone" ||
    b === "sea_lantern" ||
    b === "shroomlight" ||
    b.endsWith("_froglight") ||
    b === "campfire"
  ) {
    return { sym: "*", label: "light" };
  }
  if (b.endsWith("_fence") || b.endsWith("_wall") || b.endsWith("_bars") || b === "chain") {
    return { sym: "+", label: "fence/wall/chain" };
  }
  if (b.includes("leaves") || b === "vine" || b.includes("grass") && b !== "grass_block") {
    return { sym: "%", label: "foliage" };
  }
  if (b.includes("log") || b.includes("wood") || b.includes("pillar")) {
    return { sym: "O", label: "timber/pillar" };
  }
  return { sym: "#", label: "solid wall/block" };
}

export function renderVoxelSlice2D(
  entries: readonly VoxelSceneEntry[],
  options: VoxelSliceOptions = {},
): VoxelSlice2DResult {
  const axis: VoxelSliceAxis = options.axis ?? "y";
  const maxGrid = Math.max(16, Math.min(120, Math.floor(options.maxGridSize ?? 64)));

  if (entries.length === 0) {
    return {
      axis,
      coord: options.coord ?? 0,
      stride: 1,
      horizontalAxis: axis === "x" ? "z" : "x",
      verticalAxis: axis === "y" ? "z" : "y",
      rangeH: [0, 0],
      rangeV: [0, 0],
      grid: "(empty scene)",
      legend: { ".": "air" },
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const map = new Map<string, VoxelSceneEntry>();

  for (const e of entries) {
    if (e.type === "minecraft:air") continue;
    const x = Math.floor(e.x);
    const y = Math.floor(e.y);
    const z = Math.floor(e.z);
    map.set(key3(x, y, z), e);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const coord =
    options.coord !== undefined
      ? Math.floor(options.coord)
      : axis === "y"
        ? Math.min(maxY, minY + 1)
        : axis === "x"
          ? Math.round((minX + maxX) * 0.5)
          : Math.round((minZ + maxZ) * 0.5);

  const horizontalAxis: "x" | "z" = axis === "x" ? "z" : "x";
  const verticalAxis: "z" | "y" = axis === "y" ? "z" : "y";
  const hMin = horizontalAxis === "x" ? minX : minZ;
  const hMax = horizontalAxis === "x" ? maxX : maxZ;
  const vMin = verticalAxis === "z" ? minZ : minY;
  const vMax = verticalAxis === "z" ? maxZ : maxY;

  const spanH = Math.max(1, hMax - hMin + 1);
  const spanV = Math.max(1, vMax - vMin + 1);
  const stride = Math.max(1, Math.ceil(Math.max(spanH, spanV) / maxGrid));

  const legend: Record<string, string> = { ".": "air" };
  const lines: string[] = [];

  // Header ruler showing horizontal coordinate range
  lines.push(
    `Slice ${axis.toUpperCase()}=${coord} (${horizontalAxis.toUpperCase()}: ${hMin}..${hMax}, ${verticalAxis.toUpperCase()}: ${vMin}..${vMax}, stride=${stride})`,
  );

  // For Y cross-sections, print top Y down to bottom Y; for floor plans (Z), print north (minZ) to south (maxZ)
  const vValues: number[] = [];
  if (verticalAxis === "y") {
    for (let v = vMax; v >= vMin; v -= stride) vValues.push(v);
  } else {
    for (let v = vMin; v <= vMax; v += stride) vValues.push(v);
  }

  for (const v of vValues) {
    let row = "";
    for (let h = hMin; h <= hMax; h += stride) {
      const entry =
        axis === "y"
          ? map.get(key3(h, coord, v))
          : axis === "x"
            ? map.get(key3(coord, v, h))
            : map.get(key3(h, v, coord));
      const { sym, label } = classifySymbol(entry);
      row += sym;
      if (!(sym in legend)) legend[sym] = label;
    }
    const labelV = `${verticalAxis}=${v}`.padStart(6, " ");
    lines.push(`${labelV} | ${row}`);
  }

  return {
    axis,
    coord,
    stride,
    horizontalAxis,
    verticalAxis,
    rangeH: [hMin, hMax],
    rangeV: [vMin, vMax],
    grid: lines.join("\n"),
    legend,
  };
}
