voxel.arch.fireplace([6, 1, 2], {
  facing: "south",
  width: 3,
  chimneyHeight: 4,
  material: "cobblestone",
  trimMaterial: "stone_bricks",
  element: "fireplace",
});
voxel.setElementName("furniture");
voxel.drawTable([3, 1, 5], 3, 2, "spruce_planks", "spruce_fence");
voxel.drawChair([2, 1, 5], "east", "spruce_stairs");
voxel.drawChair([6, 1, 5], "west", "spruce_stairs");
voxel.setElementName("lighting");
voxel.placeBlock([2, 1, 2], "lantern");
voxel.placeBlock([10, 1, 2], "lantern");
voxel.placeBlock([2, 1, 8], "lantern");
voxel.placeBlock([10, 1, 8], "lantern");
