voxel.setElementName("garden");
voxel.fill([0, 0, 2], [5, 0, 7], "grass_block");
voxel.fill([1, 0, 4], [4, 0, 5], "cobblestone");
for (const [x, z] of [[1, 2], [4, 2], [1, 7], [4, 7]]) {
  voxel.fill([x, 1, z], [x, 3, z], "spruce_fence");
}
voxel.fill([1, 4, 2], [4, 4, 7], "oak_leaves");
voxel.placeBlock([1, 1, 3], "lantern");
voxel.placeBlock([4, 1, 6], "lantern");
