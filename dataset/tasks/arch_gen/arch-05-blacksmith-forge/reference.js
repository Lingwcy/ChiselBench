voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [11, 0, 9], "cobblestone");
voxel.fill([1, 0, 1], [10, 0, 8], "stone_bricks");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [11, 5, 9], "spruce_planks", true);
voxel.eraseFill([1, 1, 1], [10, 5, 8]);
for (const [x, z] of [[0, 0], [11, 0], [0, 9], [11, 9]]) {
  voxel.fill([x, 1, z], [x, 5, z], "stripped_spruce_log");
}

voxel.arch.placeDoor([5, 1, 9], {
  width: 1,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  frameMaterial: "stripped_spruce_log",
  element: "walls",
});

voxel.arch.placeWindow([0, 2, 3], {
  width: 3,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "stone_bricks",
  element: "walls",
});
voxel.arch.placeWindow([11, 2, 3], {
  width: 3,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "stone_bricks",
  element: "walls",
});

voxel.arch.fireplace([5, 1, 1], {
  facing: "south",
  width: 3,
  chimneyHeight: 8,
  material: "stone_bricks",
  trimMaterial: "cobblestone",
  element: "fireplace",
});

voxel.setElementName("interior");
voxel.drawTable([2, 1, 5], 3, 2, "spruce_slab", "spruce_fence");
for (const [lx, lz] of [[2, 2], [9, 2], [2, 7], [9, 7]]) {
  voxel.placeBlock([lx, 1, lz], "lantern");
}

voxel.arch.roof({
  bounds: [[0, 6, 0], [11, 6, 9]],
  style: "gable",
  material: "deepslate_tile_stairs",
  trimMaterial: "spruce_planks",
  overhang: 1,
  element: "roof",
});
