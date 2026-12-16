// Grounded stone & deepslate pedestal plinth
voxel.setElementName("plinth");
voxel.fill([0, 0, 0], [14, 0, 14], "deepslate_bricks");
voxel.fill([2, 1, 2], [12, 1, 12], "polished_deepslate");
voxel.fill([4, 2, 4], [10, 2, 10], "stone_bricks");

// Central glowing crystal spine grounded into the plinth
voxel.setElementName("spire");
voxel.fill([7, 2, 7], [7, 21, 7], "sea_lantern");
voxel.fill([6, 2, 7], [8, 6, 7], "amethyst_block");
voxel.fill([7, 2, 6], [7, 6, 8], "amethyst_block");

// Two intertwining helical splines sweeping up around the central core
const helixA = [];
const helixB = [];
for (let i = 0; i <= 18; i++) {
  const t = i / 18;
  const angle = t * Math.PI * 2.5;
  const r = 4.5 * (1 - t * 0.65);
  const y = 2 + i;
  helixA.push([Math.round(7 + Math.cos(angle) * r), y, Math.round(7 + Math.sin(angle) * r)]);
  helixB.push([
    Math.round(7 + Math.cos(angle + Math.PI) * r),
    y,
    Math.round(7 + Math.sin(angle + Math.PI) * r),
  ]);
}

voxel.curves.sweepSpline({
  points: helixA,
  radius: 1.5,
  profile: "circle",
  material: "amethyst_block",
  element: "spire",
});
voxel.curves.sweepSpline({
  points: helixB,
  radius: 1.4,
  profile: "circle",
  material: "dark_prismarine",
  element: "spire",
});

// Connect helices to central glowing spine at regular vertical ribs so everything is 100% grounded
for (let i = 0; i <= 18; i += 3) {
  voxel.drawLine([7, 2 + i, 7], helixA[i], "purple_stained_glass");
  voxel.drawLine([7, 2 + i, 7], helixB[i], "purple_stained_glass");
}

// Crown finial
voxel.placeBlock([7, 22, 7], "sea_lantern");
