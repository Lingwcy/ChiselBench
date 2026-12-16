voxel.setElementName("terrain");
voxel.fill([0, 0, 0], [14, 0, 14], "grass_block");
voxel.fill([0, 1, 0], [14, 4, 6], "stone");
voxel.fill([0, 5, 0], [14, 5, 6], "moss_block");
voxel.fill([2, 1, 6], [12, 2, 8], "cobblestone");

voxel.setElementName("waterfall");
voxel.fill([6, 0, 7], [8, 0, 13], "water");
voxel.fill([6, 1, 6], [8, 5, 7], "water");
voxel.fill([6, 5, 2], [8, 5, 6], "water");

voxel.flora.tree([11, 6, 3], { species: "cherry_blossom", height: 7, seed: 42 });

voxel.setElementName("decor");
for (const [lx, ly, lz] of [[4, 1, 9], [10, 1, 9], [4, 6, 4], [9, 6, 4]]) {
  voxel.placeBlock([lx, ly, lz], "stone_brick_wall");
  voxel.placeBlock([lx, ly + 1, lz], "lantern");
}
