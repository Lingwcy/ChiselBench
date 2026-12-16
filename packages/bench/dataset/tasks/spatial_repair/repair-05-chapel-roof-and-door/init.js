voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [9, 0, 9], "stone_bricks");
voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [9, 5, 9], "stone_bricks", true);
voxel.eraseFill([1, 1, 1], [8, 4, 8]);
voxel.arch.placeDoor([4, 1, 9], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "polished_andesite",
  element: "walls",
});
voxel.setElementName("interior");
voxel.placeBlock([3, 1, 3], "lantern");
voxel.placeBlock([6, 1, 6], "lantern");

voxel.eraseFill([4, 5, 4], [5, 5, 5]);
voxel.placeBlock([4, 1, 8], "cobblestone");
voxel.placeBlock([4, 2, 8], "cobblestone");
