voxel.terrain.generate({
  bounds: [[-14, 0, -14], [14, 14, 14]],
  preset: "river_valley",
  amplitude: 10,
  erosionIterations: 200,
  seed: 77,
});
const pad = voxel.terrain.gradeFootprint({
  bounds: [[-12, 0, -4], [-6, 0, 4]],
  blendRadius: 3,
});
voxel.flora.tree([-9, pad.targetY + 1, -3], {
  species: "cherry_blossom",
  height: 9,
  seed: 42,
});
const eastY = voxel.terrain.heightAt(10, 0);
voxel.flora.buildPath([-6, pad.targetY, 0], [10, eastY, 0], {
  width: 1.6,
  addLanterns: true,
});
