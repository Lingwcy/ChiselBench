voxel.setElementName("shell");
voxel.fill([0, 0, 0], [9, 0, 9], "stone_bricks");
voxel.drawBox([0, 1, 0], [9, 5, 9], "oak_planks", true);
voxel.eraseFill([1, 1, 1], [8, 5, 8]);
voxel.arch.placeDoor([4, 1, 9], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "stripped_oak_log",
  element: "shell",
});
voxel.placeBlock([3, 1, 3], "lantern");
voxel.placeBlock([6, 1, 6], "lantern");
