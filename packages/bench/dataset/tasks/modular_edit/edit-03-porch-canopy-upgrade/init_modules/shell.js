voxel.setElementName("shell");
voxel.fill([0, 0, 0], [10, 0, 9], "stone_bricks");
voxel.drawBox([0, 1, 0], [10, 5, 9], "oak_planks", true);
voxel.eraseFill([1, 1, 1], [9, 5, 8]);
voxel.arch.placeDoor([5, 1, 9], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "stripped_oak_log",
  element: "shell",
});
voxel.placeBlock([3, 1, 3], "lantern");
voxel.placeBlock([7, 1, 3], "lantern");
