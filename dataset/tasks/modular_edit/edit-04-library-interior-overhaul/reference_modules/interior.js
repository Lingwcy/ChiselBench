voxel.setElementName("interior");
// North wall bookshelves (z=1, away from shell wall at z=0)
voxel.fill([2, 1, 1], [11, 3, 1], "bookshelf");
// Reading table & chairs in center
voxel.drawTable([5, 1, 5], 4, 2, "oak_slab", "oak_fence");
voxel.drawChair([6, 1, 4], "south", "oak_stairs");
voxel.drawChair([7, 1, 7], "north", "oak_stairs");
// Distributed lanterns achieving >=80% interior light coverage
for (const [lx, lz] of [
  [2, 2],
  [11, 2],
  [2, 9],
  [11, 9],
  [6, 2],
  [3, 6],
  [10, 6],
  [6, 9],
]) {
  voxel.placeBlock([lx, 1, lz], "lantern");
}
