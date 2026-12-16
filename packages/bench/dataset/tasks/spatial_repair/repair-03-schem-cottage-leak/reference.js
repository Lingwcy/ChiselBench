// Remove injected floating debris cluster
voxel.eraseFill([16, 6, 2], [17, 7, 3]);
// Restore punctured roof blocks
voxel.setElementName("roof");
voxel.placeBlock([6, 10, 5], "minecraft:spruce_slab", {"half":"bottom"});
voxel.placeBlock([6, 9, 6], "minecraft:deepslate_tiles");
voxel.placeBlock([6, 10, 6], "minecraft:deepslate_tiles_stairs", {"facing":"north","half":"bottom","shape":"straight"});
voxel.placeBlock([7, 10, 5], "minecraft:deepslate_tiles_stairs", {"facing":"west","half":"bottom","shape":"straight"});
voxel.placeBlock([7, 9, 6], "minecraft:deepslate_tiles");
voxel.placeBlock([7, 10, 6], "minecraft:deepslate_tiles_stairs", {"facing":"north","half":"bottom","shape":"outer_left"});
