import { VoxelShapes } from "./shapes.ts";
import { formatArgsPreview } from "./core.ts";
import type { BlockFacing } from "../../shared/voxel.ts";

/**
 * VoxelInteriors: Furniture, openings, and interior prefabs.
 * Every method supports `(x, y, z, ...)`, `([x, y, z], ...)`, and `({ x, y, z }, ...)`.
 */
export class VoxelInteriors extends VoxelShapes {
  public drawTable(...args: unknown[]): void {
    const p = this.parsePoint(args, 0);
    if (!p) {
      throw new Error(`drawTable() requires position coordinates — received ${formatArgsPreview(args)}.`);
    }
    const width = Number(args[p.nextIndex] ?? 2);
    const depth = Number(args[p.nextIndex + 1] ?? 2);
    const material = typeof args[p.nextIndex + 2] === "string" ? (args[p.nextIndex + 2] as string) : "oak_planks";
    const legMaterial = typeof args[p.nextIndex + 3] === "string" ? (args[p.nextIndex + 3] as string) : "oak_fence";

    const w = Math.max(1, Math.floor(width));
    const d = Math.max(1, Math.floor(depth));
    this.fill(p.x, p.y + 1, p.z, p.x + w - 1, p.y + 1, p.z + d - 1, material);
    this.placeBlock(p.x, p.y, p.z, legMaterial);
    this.placeBlock(p.x + w - 1, p.y, p.z, legMaterial);
    this.placeBlock(p.x, p.y, p.z + d - 1, legMaterial);
    this.placeBlock(p.x + w - 1, p.y, p.z + d - 1, legMaterial);
  }

  public drawChair(...args: unknown[]): void {
    const p = this.parsePoint(args, 0);
    if (!p) {
      throw new Error(`drawChair() requires position coordinates — received ${formatArgsPreview(args)}.`);
    }
    const facingArg = args[p.nextIndex];
    const facing: BlockFacing =
      facingArg === "north" ||
      facingArg === "south" ||
      facingArg === "east" ||
      facingArg === "west"
        ? facingArg
        : "north";
    const material =
      typeof args[p.nextIndex + 1] === "string"
        ? (args[p.nextIndex + 1] as string)
        : "oak_stairs";
    this.placeBlock(p.x, p.y, p.z, material, { facing });
  }

  public drawShelf(...args: unknown[]): void {
    const p1 = this.parsePoint(args, 0);
    const p2 = p1 ? this.parsePoint(args, p1.nextIndex) : null;
    if (!p1 || !p2) {
      throw new Error(`drawShelf() requires two 3D points — received ${formatArgsPreview(args)}.`);
    }
    const material =
      typeof args[p2.nextIndex] === "string" ? (args[p2.nextIndex] as string) : "bookshelf";
    this.fill(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, material);
  }

  public drawWindow(...args: unknown[]): void {
    const p = this.parsePoint(args, 0);
    if (!p) {
      throw new Error(`drawWindow() requires position coordinates — received ${formatArgsPreview(args)}.`);
    }
    const width = Number(args[p.nextIndex] ?? 2);
    const height = Number(args[p.nextIndex + 1] ?? 2);
    const axis: "x" | "z" = args[p.nextIndex + 2] === "z" ? "z" : "x";
    const glassType =
      typeof args[p.nextIndex + 3] === "string"
        ? (args[p.nextIndex + 3] as string)
        : "glass_pane";

    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (axis === "x") {
      this.eraseFill(p.x, p.y, p.z, p.x + w - 1, p.y + h - 1, p.z);
      this.fill(p.x, p.y, p.z, p.x + w - 1, p.y + h - 1, p.z, glassType);
    } else {
      this.eraseFill(p.x, p.y, p.z, p.x, p.y + h - 1, p.z + w - 1);
      this.fill(p.x, p.y, p.z, p.x, p.y + h - 1, p.z + w - 1, glassType);
    }
  }

  public drawSpiralStairs(...args: unknown[]): void {
    const center = this.parsePoint(args, 0);
    if (!center) {
      throw new Error(
        `drawSpiralStairs() requires center coordinates — received ${formatArgsPreview(args)}.`,
      );
    }
    const radius = Number(args[center.nextIndex] ?? 3);
    const totalHeight = Number(args[center.nextIndex + 1] ?? 6);
    const material =
      typeof args[center.nextIndex + 2] === "string"
        ? (args[center.nextIndex + 2] as string)
        : "quartz_stairs";

    const height = Math.max(1, Math.floor(totalHeight));
    for (let h = 0; h < height; h++) {
      const angle = (h * 45 * Math.PI) / 180;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      let facing: BlockFacing = "north";
      if (Math.abs(x) > Math.abs(z)) facing = x > 0 ? "west" : "east";
      else facing = z > 0 ? "north" : "south";
      this.placeBlock(center.x + x, center.y + h, center.z + z, material, { facing });
    }
  }
}
