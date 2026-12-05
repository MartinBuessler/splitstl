// Wall hook with screw holes, printed on its side (strong layers along the arm).
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer).

/* [Hook] */
// Hook style
style = "J"; // [J:J hook, double:Double hook, peg:Peg]
// Width (mm)
width = 20; // [10:1:40]
// Thickness (mm)
thickness = 5; // [3:0.5:10]
// Reach from the wall (mm)
reach = 35; // [15:1:80]
// Height of the lip at the tip (mm)
lip = 12; // [0:1:30]

/* [Back plate] */
// Plate height (mm)
plate = 60; // [40:1:120]
// Screw holes
holes = 2; // [0:None, 1:One, 2:Two]
// Screw diameter (mm)
screw = 4; // [3:0.5:6]
// Countersunk screw heads
countersink = true;

/* [Hidden] */
$fn = 40;
r = min(thickness * 0.3, 2);

// Side view: x = out from the wall, y = up. The back face is on the wall (x = 0).
module arm(len, tip) {
  square([len, thickness]);
  if (tip > 0) translate([len - thickness, 0]) square([thickness, thickness + tip]);
}

module profile() {
  offset(r = r) offset(delta = -r) union() {
    square([thickness, plate]);
    if (style == "J") arm(reach, lip);
    if (style == "double") {
      arm(reach, lip);
      translate([0, plate * 0.5]) arm(reach * 0.6, lip * 0.6);
    }
    if (style == "peg")
      hull() {
        translate([thickness / 2, thickness / 2]) circle(d = thickness);
        translate([reach, thickness / 2 + reach * tan(15)]) circle(d = thickness * 1.2);
      }
  }
}

hole_y = holes == 1 ? [plate - 8 - screw / 2] : holes == 2 ? [plate - 8 - screw / 2, thickness + 6 + screw / 2] : [];

difference() {
  linear_extrude(width) profile();
  for (y = hole_y)
    translate([0, y, width / 2]) rotate([0, 90, 0]) {
      translate([0, 0, -1]) cylinder(d = screw + 0.4, h = thickness + 2);
      if (countersink) translate([0, 0, thickness - screw * 0.6]) cylinder(d1 = screw + 0.4, d2 = screw * 2.2, h = screw * 0.6 + 0.01);
    }
}
