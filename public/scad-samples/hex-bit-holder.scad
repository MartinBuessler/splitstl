// Hex bit holder: rows of hexagonal sockets, flat or stepped so the back rows stay easy to grab.
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer).

/* [Bits] */
// Bit size across flats
bit = 6.35; // [4:4 mm, 6.35:1/4 inch, 8:8 mm]
// Bits per row
columns = 6; // [2:1:12]
// Rows
rows = 2; // [1:1:4]
// Socket depth (mm)
socket = 12; // [6:1:25]
// Fit clearance (mm)
clearance = 0.25; // [0:0.05:0.6]

/* [Block] */
// Shape
style = "stepped"; // [flat:Flat block, stepped:Stepped rows]
// Space between bits (mm)
spacing = 4; // [2:0.5:10]
// Height of each step (mm)
step = 6; // [2:1:15]
// Chamfer the socket openings
chamfer = true;

/* [Hidden] */
af = bit + 2 * clearance;
hex_d = af / cos(30);
pitch = hex_d + spacing;
floor_t = 2;
w = columns * pitch + spacing;
d = rows * pitch + spacing;

function row_top(r) = floor_t + socket + (style == "stepped" ? r * step : 0);

module socket_cut(h) {
  translate([0, 0, h - socket]) cylinder(d = hex_d, h = socket + 1, $fn = 6);
  if (chamfer) translate([0, 0, h - 0.8]) cylinder(d1 = hex_d, d2 = hex_d + 1.6, h = 0.81, $fn = 6);
}

difference() {
  union()
    for (r = [0 : rows - 1])
      translate([0, r * pitch, 0]) cube([w, r == rows - 1 ? pitch + spacing : pitch + 0.01, row_top(r)]);
  for (r = [0 : rows - 1], c = [0 : columns - 1])
    translate([spacing + pitch / 2 + c * pitch - spacing / 2, spacing + pitch / 2 + r * pitch - spacing / 2, 0]) socket_cut(row_top(r));
}
