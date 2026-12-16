voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [10, 0, 10], "cobblestone");
voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [10, 9, 10], "spruce_planks", true);
voxel.eraseFill([1, 1, 1], [9, 8, 9]);
voxel.arch.placeDoor([5, 1, 10], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  frameMaterial: "stripped_spruce_log",
  element: "walls",
});
voxel.setElementName("second_floor");
voxel.fill([1, 4, 1], [9, 4, 9], "oak_planks");
voxel.eraseFill([2, 4, 2], [4, 4, 7]);

voxel.arch.staircase([3, 1, 7], [3, 5, 3], {
  width: 1,
  material: "spruce_stairs",
  headroom: 3,
  element: "stairs",
});
voxel.setElementName("interior");
voxel.placeBlock([7, 1, 7], "lantern");
voxel.placeBlock([7, 5, 7], "lantern");

// Planted defects: low beam over stair step, roof hole, and floating debris
voxel.setElementName("second_floor");
voxel.placeBlock([3, 3, 6], "oak_planks");
voxel.eraseFill([6, 9, 5], [7, 9, 6]);
voxel.setElementName("debris");
voxel.fill([13, 6, 4], [14, 7, 5], "oak_planks");
