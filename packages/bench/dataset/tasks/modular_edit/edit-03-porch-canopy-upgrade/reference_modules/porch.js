voxel.setElementName("porch");
// Raised timber porch deck (local z=0..5 -> world z=10..15)
voxel.fill([1, 0, 0], [9, 0, 5], "spruce_planks");
// Fence railings leaving south-center entry open at x=4..6
voxel.fill([1, 1, 1], [1, 1, 5], "spruce_fence");
voxel.fill([9, 1, 1], [9, 1, 5], "spruce_fence");
voxel.fill([2, 1, 5], [3, 1, 5], "spruce_fence");
voxel.fill([7, 1, 5], [8, 1, 5], "spruce_fence");
// Corner canopy pillars grounded on deck
for (const [px, pz] of [[1, 1], [9, 1], [1, 5], [9, 5]]) {
  voxel.fill([px, 1, pz], [px, 4, pz], "stripped_dark_oak_log");
}
// Overhead dark oak canopy
voxel.fill([1, 5, 1], [9, 5, 5], "dark_oak_slab");
// Porch lanterns
voxel.placeBlock([2, 1, 4], "lantern");
voxel.placeBlock([8, 1, 4], "lantern");
