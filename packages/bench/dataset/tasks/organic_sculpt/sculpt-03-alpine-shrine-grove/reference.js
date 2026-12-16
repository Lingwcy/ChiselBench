// Natural rolling hills terrain
voxel.setElementName("terrain");
voxel.terrain.generate({
  bounds: [[0, 0, 0], [25, 10, 25]],
  preset: "rolling_hills",
  amplitude: 4,
  erosionIterations: 2,
  seed: 303,
});

// Grade central shrine plateau
const { targetY } = voxel.terrain.gradeFootprint({
  bounds: [[9, 0, 9], [16, 12, 16]],
  blendRadius: 3,
});

// Grounded stone shrine plinth + pillars + lanterns
voxel.setElementName("shrine");
voxel.fill([10, targetY, 10], [15, targetY, 15], "stone_bricks");
voxel.fill([11, targetY + 1, 11], [14, targetY + 1, 14], "chiseled_stone_bricks");
for (const [px, pz] of [[10, 10], [15, 10], [10, 15], [15, 15]]) {
  voxel.fill([px, targetY + 1, pz], [px, targetY + 4, pz], "stripped_spruce_log");
  voxel.placeBlock([px, targetY + 5, pz], "lantern");
}
voxel.fill([10, targetY + 4, 10], [15, targetY + 4, 15], "dark_prismarine_slab");
voxel.placeBlock([12, targetY + 2, 12], "sea_lantern");
voxel.placeBlock([13, targetY + 2, 13], "sea_lantern");

// Lantern-lit path from south edge to shrine plateau
voxel.setElementName("path");
voxel.flora.buildPath([12, targetY, 23], [12, targetY, 15], {
  width: 1.8,
  addLanterns: true,
});

// Grounded cherry blossom trees flanking the shrine
voxel.setElementName("flora");
const h1 = voxel.terrain.heightAt(5, 8);
voxel.flora.tree([5, h1 + 1, 8], { species: "cherry_blossom", height: 7, seed: 11 });
const h2 = voxel.terrain.heightAt(20, 9);
voxel.flora.tree([20, h2 + 1, 9], { species: "cherry_blossom", height: 7, seed: 22 });
