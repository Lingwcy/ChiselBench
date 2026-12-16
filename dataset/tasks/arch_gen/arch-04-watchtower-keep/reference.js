// Ground foundation
voxel.setElementName("foundation");
voxel.fill([0, 0, 0], [11, 0, 11], "stone_bricks");
voxel.fill([1, 0, 1], [10, 0, 10], "cobblestone");

// Two-story stone walls with cleared interior
voxel.setElementName("walls");
voxel.drawBox([0, 1, 0], [11, 10, 11], "stone_bricks", true);
voxel.eraseFill([1, 1, 1], [10, 10, 10]);

// Corner dark oak timber buttresses
for (const [x, z] of [[0, 0], [11, 0], [0, 11], [11, 11]]) {
  voxel.fill([x, 1, z], [x, 10, z], "stripped_dark_oak_log");
}

// Second-floor slab at Y=5 (leaving stairwell opening on west side x=2..4, z=2..7)
voxel.setElementName("floor_2");
voxel.fill([1, 5, 1], [10, 5, 10], "oak_planks");
voxel.eraseFill([2, 5, 2], [4, 5, 8]);

// Internal staircase from ground (x=3, y=1, z=7) up to 2nd floor (x=3, y=6, z=2)
voxel.arch.staircase([3, 1, 7], [3, 6, 2], {
  width: 2,
  material: "oak_stairs",
  railingMaterial: "oak_fence",
  headroom: 3,
  element: "stairs",
});

// South entrance door
voxel.arch.placeDoor([6, 1, 11], {
  width: 2,
  facing: "south",
  wallThickness: 1,
  material: "dark_oak_door",
  frameMaterial: "chiseled_stone_bricks",
  element: "walls",
});

// Observation windows on ground & upper floors
voxel.arch.placeWindow([11, 2, 4], {
  width: 3,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "stone_bricks",
  element: "walls",
});
voxel.arch.placeWindow([11, 7, 4], {
  width: 3,
  height: 2,
  facing: "east",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "stone_bricks",
  element: "walls",
});
voxel.arch.placeWindow([0, 7, 4], {
  width: 3,
  height: 2,
  facing: "west",
  wallThickness: 1,
  glassMaterial: "glass_pane",
  frameMaterial: "stone_bricks",
  element: "walls",
});

// Distributed interior lighting on both floors
voxel.setElementName("interior");
for (const [lx, ly, lz] of [
  [2, 1, 9],
  [9, 1, 9],
  [9, 1, 2],
  [6, 1, 5],
  [8, 6, 3],
  [8, 6, 8],
  [2, 6, 9],
]) {
  voxel.placeBlock([lx, ly, lz], "lantern");
}

// Hip roof seated directly on Y=10 walls
voxel.arch.roof({
  bounds: [[0, 11, 0], [11, 11, 11]],
  style: "hip",
  material: "deepslate_tile_stairs",
  trimMaterial: "stone_brick_slab",
  overhang: 1,
  element: "roof",
});
