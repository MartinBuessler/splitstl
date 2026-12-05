// Storage box with a slip-on lid, printed side by side.
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer).

/* [Box] */
// Inside width (mm)
width = 80; // [20:5:250]
// Inside depth (mm)
depth = 60; // [20:5:250]
// Inside height (mm)
height = 40; // [10:5:150]
// Wall thickness (mm)
wall = 2; // [1.2:0.4:4]
// Corner radius (mm)
radius = 4; // [0:1:15]
// Dividers across the width
dividers = 1; // [0:1:6]

/* [Lid] */
// Lid
lid = "slip"; // [slip:Slip-on lid, none:No lid]
// Clearance between box and lid (mm)
clearance = 0.3; // [0.1:0.05:0.6]
// Height of the lid rim (mm)
rim = 8; // [4:1:20]

/* [Hidden] */
$fn = 48;
gap = 10;

module rounded(w, d, r) {
  rr = min(r, w / 2 - 0.01, d / 2 - 0.01);
  if (rr > 0) offset(r = rr) square([w - 2 * rr, d - 2 * rr], center = true);
  else square([w, d], center = true);
}

ow = width + 2 * wall;
od = depth + 2 * wall;
oh = height + wall;

module box() {
  difference() {
    linear_extrude(oh) rounded(ow, od, radius);
    translate([0, 0, wall]) linear_extrude(oh) rounded(width, depth, max(radius - wall, 0));
  }
  // Dividers, a little lower than the walls so the lid still fits.
  if (dividers > 0)
    for (i = [1 : dividers])
      translate([-width / 2 + i * width / (dividers + 1) - wall / 4, -depth / 2 - 0.01, 0])
        cube([wall / 2, depth + 0.02, oh - 1]);
}

// Printed upside down: the top plate on the bed, the rim around the box's walls.
module slip_lid() {
  iw = ow + 2 * clearance;
  id = od + 2 * clearance;
  lw = iw + 2 * wall;
  ld = id + 2 * wall;
  difference() {
    linear_extrude(wall + rim) rounded(lw, ld, radius + wall + clearance);
    translate([0, 0, wall]) linear_extrude(rim + 1) rounded(iw, id, radius + clearance);
  }
}

box();
if (lid == "slip") translate([ow + gap + clearance + wall, 0, 0]) slip_lid();
