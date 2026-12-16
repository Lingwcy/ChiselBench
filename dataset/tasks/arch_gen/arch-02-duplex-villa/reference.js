voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [16, 0, 12], "polished_andesite");
voxel.fill([1, 0, 1], [15, 0, 11], "oak_planks");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [16, 10, 12], "smooth_quartz", true);
voxel.eraseFill([1, 1, 1], [15, 10, 11]);
// Second-floor slab
voxel.fill([1, 5, 1], [15, 5, 11], "spruce_planks");
// Corner pillars
for (const [cx, cz] of [[0, 0], [16, 0], [0, 12], [16, 12]]) {
  voxel.fill([cx, 1, cz], [cx, 10, cz], "polished_deepslate");
}

// Main entrance door
voxel.arch.placeDoor([8, 1, 12], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "dark_oak_door",
  frameMaterial: "polished_deepslate",
  element: "doors",
});

// Interior walkable staircase from y=1 to y=6 (auto-carves headroom through y=5 floor)
voxel.arch.staircase([2, 1, 2], [2, 6, 7], {
  width: 3,
  material: "oak_planks",
  railingMaterial: "oak_fence",
  headroom: 3,
  element: "stairs",
});

// Windows on both stories
for (const fy of [2, 7]) {
  voxel.arch.placeWindow([0, fy, 6], {
    width: 3,
    height: 2,
    facing: "west",
    wallThickness: 1,
    glassMaterial: "glass",
    frameMaterial: "polished_deepslate",
    element: "windows",
  });
  voxel.arch.placeWindow([16, fy, 6], {
    width: 3,
    height: 2,
    facing: "east",
    wallThickness: 1,
    glassMaterial: "glass",
    frameMaterial: "polished_deepslate",
    element: "windows",
  });
}

// Ground and upper floor lighting
voxel.setElementName("interior");
for (const fy of [1, 6]) {
  voxel.placeBlock([14, fy, 2], "lantern");
  voxel.placeBlock([14, fy, 10], "lantern");
  voxel.placeBlock([8, fy, 2], "lantern");
}

// Sealed gable roof
voxel.arch.roof({
  bounds: [[0, 11, 0], [16, 11, 12]],
  style: "gable",
  material: "deepslate_tiles",
  trimMaterial: "polished_deepslate",
  overhang: 1,
  element: "roof",
});
