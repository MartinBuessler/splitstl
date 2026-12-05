// Snap-in cable clip for one or more cables, with a screw tab or a flat pad for double-sided tape.
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer).

/* [Clip] */
// Cable diameter (mm)
cable = 6; // [2:0.5:20]
// Cables side by side
count = 1; // [1:1:6]
// Clip width (mm)
width = 10; // [5:1:30]
// Wall thickness (mm)
wall = 1.6; // [1:0.2:4]
// Opening, % of the cable diameter
opening = 75; // [50:5:95]

/* [Mounting] */
// Mounting
mount = "screw"; // [screw:Screw tab, tape:Tape pad, none:No base]
// Screw diameter (mm)
screw = 3.5; // [2:0.5:5]
// Base thickness (mm)
base = 2; // [1:0.5:5]

/* [Hidden] */
$fn = 64;
ro = cable / 2 + wall;
pitch = 2 * ro - wall / 2;
row = (count - 1) * pitch;
tab = mount == "screw" ? screw * 2 + 4 : mount == "tape" ? 3 : 0;
bh = mount == "none" ? 0 : base;

// Side view of one ring: x across the clip, y up; the opening is at the top.
module ring() {
  difference() {
    union() {
      translate([0, ro]) circle(r = ro);
      // a wider foot where the ring meets the base
      translate([-ro * 0.7, 0]) square([ro * 1.4, wall]);
    }
    translate([0, ro]) circle(r = cable / 2);
    translate([-cable * opening / 200, ro]) square([cable * opening / 100, ro + 1]);
  }
}

module profile() {
  for (i = [0 : count - 1]) translate([i * pitch - row / 2, bh > 0 ? bh - 0.3 : 0]) ring();
  if (bh > 0) translate([-row / 2 - ro - tab, 0]) square([row + 2 * ro + 2 * tab, bh]);
}

difference() {
  rotate([90, 0, 0]) linear_extrude(width, center = true) profile();
  if (mount == "screw")
    for (s = [-1, 1])
      translate([s * (row / 2 + ro + tab / 2), 0, -1]) cylinder(d = screw + 0.3, h = bh + 2);
}
