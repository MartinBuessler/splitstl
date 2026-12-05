// Plant pot with a drainage hole, small feet and a saucer printed beside it. Round or faceted, straight or twisted.
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer).

/* [Pot] */
// Diameter at the top (mm)
top = 100; // [40:5:200]
// Diameter at the bottom (mm)
bottom = 75; // [30:5:200]
// Height (mm)
height = 90; // [30:5:200]
// Wall thickness (mm)
wall = 2; // [1.2:0.4:4]
// Shape
sides = 6; // [0:Round, 6:Hexagon, 8:Octagon, 12:Twelve sides]
// Twist from bottom to top (degrees)
twist = 30; // [0:5:90]

/* [Drainage] */
// Drainage hole diameter (mm)
hole = 12; // [0:1:30]
// Three feet under the pot
feet = true;
// Saucer
saucer = true;

/* [Hidden] */
fn = sides == 0 ? 96 : sides;
k = top / bottom;
lift = feet ? 3 : 0;
slices = twist > 0 ? 36 : 1;
// Size of the outer shape at height z (it grows linearly from the bottom to the top).
function f(z) = 1 + (k - 1) * z / height;

module section(d) {
  rotate(sides == 0 ? 0 : 180 / fn) circle(d = d, $fn = fn);
}

module pot() {
  difference() {
    linear_extrude(height, scale = k, twist = twist, slices = slices) section(bottom);
    // The inside starts on the floor, turned and scaled like the outside at that height.
    translate([0, 0, wall]) rotate(-twist * wall / height)
      linear_extrude(height, scale = f(height + wall) / f(wall), twist = twist, slices = slices)
        scale(f(wall)) offset(delta = -wall) section(bottom);
    if (hole > 0) translate([0, 0, -1]) cylinder(d = hole, h = wall + 2, $fn = 48);
  }
}

module saucer_dish() {
  d = bottom + 16;
  difference() {
    cylinder(d = d, h = 10, $fn = 96);
    translate([0, 0, 2]) cylinder(d = d - 2 * wall, h = 10, $fn = 96);
  }
}

translate([0, 0, lift]) pot();
if (feet)
  for (a = [90, 210, 330])
    rotate(a) translate([bottom * 0.3, 0, 0]) cylinder(d = 10, h = lift + 0.5, $fn = 32);
if (saucer) translate([top / 2 + bottom / 2 + 18, 0, 0]) saucer_dish();
