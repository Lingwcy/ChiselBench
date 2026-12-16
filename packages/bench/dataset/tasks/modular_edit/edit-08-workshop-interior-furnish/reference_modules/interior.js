voxel.setElementName("interior");
voxel.fill([0, 0, 0], [0, 2, 3], "bookshelf");
voxel.fill([7, 0, 0], [7, 2, 3], "bookshelf");
voxel.drawTable([2, 0, 1], 3, 2, "oak_slab", "oak_fence");
voxel.drawChair([3, 0, 3], "north", "oak_stairs");
voxel.placeBlock([1, 0, 0], "lantern");
voxel.placeBlock([6, 0, 0], "lantern");
voxel.placeBlock([1, 0, 6], "lantern");
voxel.placeBlock([6, 0, 6], "lantern");
