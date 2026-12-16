voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [13, 0, 11], "cut_sandstone");
voxel.fill([1, 0, 1], [12, 0, 10], "smooth_sandstone");
voxel.fill([5, 0, 4], [8, 0, 7], "water");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [13, 5, 11], "sandstone", true);
voxel.eraseFill([1, 1, 1], [12, 5, 10]);
for (const [x, z] of [[0, 0], [13, 0], [0, 11], [13, 11]]) {
  voxel.fill([x, 1, z], [x, 5, z], "orange_terracotta");
}

voxel.arch.placeDoor([6, 1, 11], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "acacia_door",
  frameMaterial: "orange_terracotta",
  element: "walls",
});

voxel.arch.placeWindow([0, 2, 3], {
  width: 5,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "orange_terracotta",
  element: "walls",
});
voxel.arch.placeWindow([13, 2, 3], {
  width: 5,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "orange_terracotta",
  element: "walls",
});

voxel.setElementName("interior");
for (const [lx, lz] of [[3, 2], [10, 2], [3, 9], [10, 9], [6, 2]]) {
  voxel.placeBlock([lx, 1, lz], "lantern");
}

voxel.arch.roof({
  bounds: [[0, 6, 0], [13, 6, 11]],
  style: "hip",
  material: "red_sandstone_stairs",
  trimMaterial: "orange_terracotta",
  overhang: 1,
  element: "roof",
});
