voxel.setElementName("shell");
voxel.fill([0, 0, 0], [13, 0, 11], "stone_bricks");
voxel.fill([1, 0, 1], [12, 0, 10], "spruce_planks");
voxel.drawBox([0, 1, 0], [13, 6, 11], "oak_planks", true);
voxel.eraseFill([1, 1, 1], [12, 6, 10]);
voxel.arch.placeDoor([6, 1, 11], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "stripped_oak_log",
  element: "shell",
});
voxel.arch.placeWindow([0, 2, 4], {
  width: 3,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "shell",
});
voxel.arch.placeWindow([13, 2, 4], {
  width: 3,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "shell",
});
