voxel.setElementName("plinth");
voxel.fill([0, 0, 0], [16, 0, 8], "cobblestone");
voxel.fill([0, 1, 2], [3, 2, 6], "stone_bricks");
voxel.fill([13, 1, 2], [16, 2, 6], "stone_bricks");

voxel.curves.sweepSpline({
  points: [
    [1, 1, 4],
    [2, 7, 4],
    [8, 12, 4],
    [14, 7, 4],
    [15, 1, 4],
  ],
  radius: 1.8,
  profile: "ridged_oval",
  material: "stone_bricks",
  fitSubBlocks: true,
  element: "arch",
});

voxel.setElementName("trim");
for (const [x, z] of [[2, 1], [14, 1], [2, 7], [14, 7]]) {
  voxel.fill([x, 1, z], [x, 2, z], "mossy_stone_brick_wall");
  voxel.placeBlock([x, 3, z], "lantern");
}
voxel.fill([5, 0, 3], [11, 0, 5], "mossy_cobblestone");
