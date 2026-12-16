voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [10, 0, 12], "stone_bricks");
voxel.fill([1, 0, 1], [9, 0, 11], "spruce_planks");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [10, 9, 12], "bricks", true);
voxel.eraseFill([1, 1, 1], [9, 9, 11]);
for (const [x, z] of [[0, 0], [10, 0], [0, 12], [10, 12]]) {
  voxel.fill([x, 1, z], [x, 9, z], "stone_bricks");
}

voxel.setElementName("second_floor");
voxel.fill([1, 5, 1], [9, 5, 11], "oak_planks");
voxel.eraseFill([6, 5, 2], [9, 5, 9]);

voxel.arch.staircase([7, 1, 8], [7, 6, 3], {
  width: 2,
  material: "spruce_stairs",
  railingMaterial: "spruce_fence",
  headroom: 3,
  element: "stairs",
});

voxel.arch.placeDoor([4, 1, 12], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "dark_oak_door",
  frameMaterial: "stone_bricks",
  element: "walls",
});

voxel.arch.placeWindow([0, 2, 4], {
  width: 4,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "smooth_quartz",
  element: "walls",
});
voxel.arch.placeWindow([0, 6, 4], {
  width: 4,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "smooth_quartz",
  element: "walls",
});
voxel.arch.placeWindow([3, 6, 12], {
  width: 4,
  height: 2,
  facing: "south",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "smooth_quartz",
  element: "walls",
});

voxel.setElementName("interior");
for (const [lx, ly, lz] of [
  [3, 1, 3],
  [3, 1, 9],
  [8, 1, 10],
  [3, 6, 3],
  [3, 6, 9],
  [8, 6, 10],
]) {
  voxel.placeBlock([lx, ly, lz], "lantern");
}

voxel.arch.roof({
  bounds: [[0, 10, 0], [10, 10, 12]],
  style: "gable",
  material: "deepslate_tile_stairs",
  trimMaterial: "smooth_quartz",
  overhang: 1,
  element: "roof",
});
