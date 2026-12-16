// Grounded stone plinth
voxel.setElementName("plinth");
voxel.fill([-12, 0, -10], [12, 1, 10], "polished_deepslate");
voxel.fill([-10, 2, -8], [10, 2, 8], "stone_bricks");

// Dragon body sweeping down onto the plinth so it is 100% grounded
const spine = [
  [-10, 3, -7],
  [-5, 8, -2],
  [0, 3, 3],
  [6, 11, 6],
  [10, 14, 9],
];
voxel.curves.sweepSpline({
  points: spine,
  radius: (t) => 2.4 * (1 - 0.35 * t),
  profile: "ridged_oval",
  material: "jade_dragon",
  fitSubBlocks: true,
  element: "dragon_body",
});

// Gold dorsal ridge accents directly attached to body
voxel.curves.decorateSpline({
  points: spine,
  spacing: 3,
  element: "spines",
  callback: ({ placeLocal }) => {
    placeLocal(0, 2, 0, "gold_block");
  },
});
