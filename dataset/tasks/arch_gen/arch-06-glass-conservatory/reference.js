voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [13, 0, 11], "stone_bricks");
voxel.fill([1, 0, 1], [12, 0, 10], "quartz_block");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [13, 5, 11], "smooth_quartz", true);
voxel.eraseFill([1, 1, 1], [12, 5, 10]);
for (const [x, z] of [[0, 0], [13, 0], [0, 11], [13, 11]]) {
  voxel.fill([x, 1, z], [x, 5, z], "quartz_pillar");
}

voxel.arch.placeDoor([6, 1, 11], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "oak_door",
  frameMaterial: "quartz_pillar",
  element: "walls",
});

voxel.arch.placeWindow([0, 2, 2], {
  width: 4,
  height: 3,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "quartz_pillar",
  element: "walls",
});
voxel.arch.placeWindow([13, 2, 2], {
  width: 4,
  height: 3,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "quartz_pillar",
  element: "walls",
});
voxel.arch.placeWindow([4, 2, 0], {
  width: 6,
  height: 3,
  facing: "north",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "quartz_pillar",
  element: "walls",
});

voxel.setElementName("interior");
for (const [px, pz] of [[2, 2], [11, 2], [2, 9], [11, 9]]) {
  voxel.placeBlock([px, 1, pz], "moss_block");
  voxel.placeBlock([px, 2, pz], "oak_leaves");
}
for (const [lx, lz] of [[4, 3], [9, 3], [4, 8], [9, 8], [6, 5]]) {
  voxel.placeBlock([lx, 1, lz], "lantern");
}

voxel.arch.roof({
  bounds: [[0, 6, 0], [13, 6, 11]],
  style: "hip",
  material: "oxidized_cut_copper_stairs",
  trimMaterial: "smooth_quartz",
  overhang: 1,
  element: "roof",
});
