// Remove injected floating debris cluster
voxel.eraseFill([15, 6, 3], [16, 7, 4]);
// Restore punctured roof blocks
voxel.setElementName("roof");
voxel.placeBlock([6, 9, 5], "minecraft:deepslate_tile_stairs");
voxel.placeBlock([6, 10, 5], "minecraft:deepslate_tile_slab", {"half":"bottom"});
voxel.placeBlock([6, 8, 6], "minecraft:deepslate_tile_stairs");
voxel.placeBlock([6, 9, 6], "minecraft:deepslate_tile_stairs", {"facing":"north","half":"bottom","shape":"straight"});
voxel.placeBlock([7, 9, 5], "minecraft:deepslate_tile_stairs");
voxel.placeBlock([7, 10, 5], "minecraft:deepslate_tile_slab", {"half":"bottom"});
voxel.placeBlock([7, 8, 6], "minecraft:deepslate_tile_stairs");
voxel.placeBlock([7, 9, 6], "minecraft:deepslate_tile_stairs", {"facing":"north","half":"bottom","shape":"straight"});
// Clear injected doorway obstruction
voxel.eraseFill([5, 1, 8], [5, 2, 8]);
