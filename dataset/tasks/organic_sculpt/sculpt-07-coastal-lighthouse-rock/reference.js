voxel.setElementName("rock_base");
voxel.fill([0, 0, 0], [14, 0, 14], "water");
voxel.fill([2, 0, 2], [12, 2, 12], "stone");
voxel.fill([3, 3, 3], [11, 4, 11], "andesite");
voxel.fill([4, 5, 4], [10, 5, 10], "cobblestone");

voxel.setElementName("tower");
for (let y = 6; y <= 17; y++) {
  const r = y < 12 ? 3 : 2;
  const mat = Math.floor((y - 6) / 2) % 2 === 0 ? "red_terracotta" : "smooth_quartz";
  for (let x = 7 - r; x <= 7 + r; x++) {
    for (let z = 7 - r; z <= 7 + r; z++) {
      const dist = Math.hypot(x - 7, z - 7);
      if (dist <= r + 0.3 && dist >= r - 1.1) {
        voxel.placeBlock([x, y, z], mat);
      }
    }
  }
}

voxel.setElementName("lantern_room");
voxel.fill([4, 18, 4], [10, 18, 10], "stone_bricks");
for (let x = 4; x <= 10; x++) {
  voxel.placeBlock([x, 19, 4], "iron_bars");
  voxel.placeBlock([x, 19, 10], "iron_bars");
}
for (let z = 4; z <= 10; z++) {
  voxel.placeBlock([4, 19, z], "iron_bars");
  voxel.placeBlock([10, 19, z], "iron_bars");
}
voxel.drawBox([5, 19, 5], [9, 21, 9], "glass_pane", true);
voxel.fill([6, 19, 6], [8, 21, 8], "sea_lantern");
voxel.fill([5, 22, 5], [9, 22, 9], "red_terracotta");
voxel.fill([6, 23, 6], [8, 23, 8], "deepslate_tile_slab");
voxel.placeBlock([7, 24, 7], "lantern");
