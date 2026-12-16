voxel.fill([0, 0, 0], [12, 0, 10], "stone_bricks");
voxel.drawBox([0, 1, 0], [12, 5, 10], "white_concrete", true);
voxel.eraseFill([1, 1, 1], [11, 5, 9]);
for (const [cx, cz] of [[0, 0], [12, 0], [0, 10], [12, 10]]) {
  voxel.fill([cx, 1, cz], [cx, 5, cz], "red_terracotta");
}
voxel.arch.placeDoor([6, 1, 10], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  element: "doors",
});
