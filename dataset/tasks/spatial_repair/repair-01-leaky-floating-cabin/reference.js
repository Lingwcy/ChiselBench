// Remove floating cluster outside east wall
voxel.eraseFill([13, 8, 4], [14, 9, 5]);
// Seal indoor roof leak
voxel.setElementName("roof");
voxel.fill([4, 5, 4], [5, 5, 5], "deepslate_tiles");
