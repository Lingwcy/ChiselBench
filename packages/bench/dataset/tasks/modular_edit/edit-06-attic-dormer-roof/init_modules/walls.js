voxel.setElementName("walls");
voxel.drawBox([0, 0, 0], [9, 4, 9], "oak_planks", true);
voxel.eraseFill([1, 0, 1], [8, 4, 8]);
voxel.arch.placeDoor([4, 0, 9], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "stripped_oak_log",
  element: "walls",
});
voxel.placeBlock([3, 0, 3], "lantern");
voxel.placeBlock([6, 0, 6], "lantern");
