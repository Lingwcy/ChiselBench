voxel.setElementName("walls");
voxel.fill([0, 0, 0], [12, 0, 10], "stone_bricks");
voxel.drawBox([0, 1, 0], [12, 9, 10], "stone_bricks", true);
voxel.eraseFill([1, 1, 1], [11, 9, 9]);
voxel.fill([1, 5, 1], [11, 5, 9], "oak_planks");
voxel.setElementName("roof");
voxel.fill([0, 10, 0], [12, 10, 10], "deepslate_tiles");

voxel.arch.placeDoor([6, 1, 10], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  element: "doors",
});

voxel.arch.staircase([2, 1, 2], [2, 6, 7], {
  width: 2,
  material: "oak_planks",
  headroom: 3,
  element: "stairs",
});

// Planted Defect 1: Obstruct interior side of south doorway
voxel.setElementName("debris");
voxel.fill([6, 1, 9], [7, 2, 9], "cobblestone");
// Planted Defect 2: Low beam colliding with stair headroom
voxel.fill([2, 4, 3], [3, 4, 4], "spruce_planks");
