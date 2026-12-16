// Remove injected floating debris cluster
voxel.eraseFill([17, 6, 3], [18, 7, 4]);
// Restore punctured roof blocks
voxel.setElementName("roof");
voxel.placeBlock([5, 9, 4], "minecraft:oxidized_cut_copper_stairs");
voxel.placeBlock([5, 10, 4], "minecraft:oxidized_cut_copper_stairs", {"facing":"south","half":"bottom","shape":"outer_left"});
voxel.placeBlock([5, 10, 5], "minecraft:oxidized_cut_copper_stairs", {"facing":"east","half":"bottom","shape":"outer_right"});
voxel.placeBlock([6, 9, 4], "minecraft:oxidized_cut_copper_stairs");
voxel.placeBlock([6, 10, 4], "minecraft:oxidized_cut_copper_stairs", {"facing":"south","half":"bottom","shape":"straight"});
voxel.placeBlock([6, 10, 5], "minecraft:oxidized_cut_copper_stairs", {"facing":"south","half":"bottom","shape":"straight"});
// Clear injected doorway obstruction
voxel.eraseFill([6, 1, 10], [6, 2, 10]);
