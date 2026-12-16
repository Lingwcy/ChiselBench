voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [12, 0, 10], "stone_bricks");
voxel.fill([1, 0, 1], [11, 0, 9], "oak_planks");

voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [12, 5, 10], "cobblestone", true);
voxel.eraseFill([1, 1, 1], [11, 5, 9]);
// Timber corner pillars
for (const [cx, cz] of [[0, 0], [12, 0], [0, 10], [12, 10]]) {
  voxel.fill([cx, 1, cz], [cx, 5, cz], "spruce_log", { axis: "y" });
}

// Entrance double door on south wall
voxel.arch.placeDoor([6, 1, 10], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "spruce_door",
  frameMaterial: "spruce_planks",
  element: "doors",
});

// Framed windows on east, west, and north walls
voxel.arch.placeWindow([0, 2, 5], {
  width: 3,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "windows",
});
voxel.arch.placeWindow([12, 2, 5], {
  width: 3,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "windows",
});
voxel.arch.placeWindow([6, 2, 0], {
  width: 3,
  height: 2,
  facing: "north",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "spruce_planks",
  element: "windows",
});

// Interior furniture and lighting
voxel.setElementName("interior");
voxel.drawTable([3, 1, 3], 3, 2, "oak_planks", "oak_fence");
voxel.placeBlock([2, 1, 2], "lantern");
voxel.placeBlock([10, 1, 2], "lantern");
voxel.placeBlock([2, 1, 8], "lantern");
voxel.placeBlock([10, 1, 8], "lantern");

// Pitched hip roof tagged as "roof"
voxel.arch.roof({
  bounds: [[0, 6, 0], [12, 6, 10]],
  style: "hip",
  material: "deepslate_tiles",
  trimMaterial: "spruce_planks",
  overhang: 1,
  element: "roof",
});
