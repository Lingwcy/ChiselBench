voxel.setElementName("terrace");
voxel.fill([0, 0, 1], [4, 0, 8], "cobblestone");
voxel.fill([0, 1, 1], [4, 1, 8], "spruce_planks");
for (let z = 1; z <= 8; z++) voxel.placeBlock([4, 2, z], "oak_fence");
for (let x = 0; x <= 4; x++) {
  voxel.placeBlock([x, 2, 1], "oak_fence");
  voxel.placeBlock([x, 2, 8], "oak_fence");
}
voxel.placeBlock([4, 3, 1], "lantern");
voxel.placeBlock([4, 3, 8], "lantern");
