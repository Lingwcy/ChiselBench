voxel.setElementName("terrain");
voxel.fill([0, 0, 0], [16, 0, 16], "grass_block");
voxel.fill([0, 1, 0], [16, 1, 16], "moss_block");
voxel.fill([4, 1, 4], [12, 1, 12], "water");
voxel.fill([0, 2, 0], [4, 2, 4], "stone");
voxel.fill([12, 2, 12], [16, 2, 16], "stone");

voxel.curves.sweepSpline({
  points: [
    [2, 2, 8],
    [8, 4, 8],
    [14, 2, 8],
  ],
  radius: 1.2,
  profile: "circle",
  material: "spruce_planks",
  fitSubBlocks: true,
  element: "bridge",
});
voxel.setElementName("bridge");
for (const [x, y] of [[3, 2], [6, 3], [8, 4], [10, 3], [13, 2]]) {
  voxel.placeBlock([x, y + 1, 7], "spruce_fence");
  voxel.placeBlock([x, y + 1, 9], "spruce_fence");
}

voxel.flora.tree([14, 3, 14], { species: "cherry_blossom", height: 8, seed: 88 });

voxel.setElementName("decor");
for (const [lx, ly, lz] of [[3, 2, 6], [13, 2, 6], [3, 2, 10], [13, 2, 10], [8, 5, 7]]) {
  voxel.placeBlock([lx, ly, lz], "cobblestone_wall");
  voxel.placeBlock([lx, ly + 1, lz], "lantern");
}
