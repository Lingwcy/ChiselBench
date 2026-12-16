// Stone foundation plinth
voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [13, 0, 11], "polished_andesite");
voxel.fill([1, 0, 1], [12, 0, 10], "spruce_planks");

// Walls shell with cleared walkable interior
voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [13, 5, 11], "white_terracotta", true);
voxel.eraseFill([1, 1, 1], [12, 5, 10]);

// Corner timber pillars
for (const [x, z] of [[0, 0], [13, 0], [0, 11], [13, 11]]) {
  voxel.fill([x, 1, z], [x, 5, z], "stripped_spruce_log");
}

// South double entrance door
voxel.arch.placeDoor([6, 1, 11], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  frameMaterial: "stripped_spruce_log",
  element: "walls",
});

// East & West framed glass windows
voxel.arch.placeWindow([0, 2, 4], {
  width: 4,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "walls",
});
voxel.arch.placeWindow([13, 2, 4], {
  width: 4,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "walls",
});

// Interior furnishings & distributed lanterns
voxel.setElementName("interior");
voxel.drawTable([5, 1, 4], 3, 2, "spruce_slab", "spruce_fence");
voxel.drawChair([6, 1, 3], "south", "spruce_stairs");
for (const [lx, lz] of [[3, 3], [10, 3], [3, 8], [10, 8], [6, 6]]) {
  voxel.placeBlock([lx, 1, lz], "lantern");
}

// Chinese curved roof with overhang
voxel.arch.roof({
  bounds: [[0, 6, 0], [13, 6, 11]],
  style: "chinese_curved",
  material: "dark_prismarine",
  trimMaterial: "spruce_planks",
  overhang: 1,
  element: "roof",
});
