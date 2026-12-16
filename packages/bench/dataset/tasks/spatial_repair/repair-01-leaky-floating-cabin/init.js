voxel.setElementName("walls");
voxel.fill([0, 0, 0], [10, 0, 10], "stone_bricks");
voxel.drawBox([0, 1, 0], [10, 4, 10], "stone_bricks", true);
// Keep interior floor open at y=1 and ceiling open to y=5 roof
voxel.eraseFill([1, 1, 1], [9, 4, 9]);
voxel.arch.placeDoor([5, 1, 10], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  element: "doors",
});
voxel.setElementName("roof");
voxel.fill([0, 5, 0], [10, 5, 10], "deepslate_tiles");
// Planted Defect 1: Indoor roof leak (2x2 hole exposing enclosed floor to sky)
voxel.eraseFill([4, 5, 4], [5, 6, 5]);
// Planted Defect 2: Floating ungrounded cluster outside east wall
voxel.setElementName("ornament");
voxel.fill([13, 8, 4], [14, 9, 5], "cracked_stone_bricks");
