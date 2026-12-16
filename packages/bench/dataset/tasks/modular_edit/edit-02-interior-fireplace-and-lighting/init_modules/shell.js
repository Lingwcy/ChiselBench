voxel.fill([0, 0, 0], [12, 0, 10], "stone_bricks");
voxel.fill([1, 0, 1], [11, 0, 9], "oak_planks");
voxel.drawBox([0, 1, 0], [12, 7, 10], "stone_bricks", true);
voxel.eraseFill([1, 1, 1], [11, 7, 9]);
voxel.arch.placeDoor([6, 1, 10], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  element: "doors",
});
