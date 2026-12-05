// Name tag or key fob with raised or engraved text.
// SplitSTL OpenSCAD sample, AGPL-3.0-or-later. Customize it at https://splitstl.com/tools/openscad-customizer.html
// or in OpenSCAD (Window > Customizer). Uses the Liberation fonts, OpenSCAD's default fonts.

/* [Text] */
// Text
label = "SplitSTL"; // 24
// Font
font = "Liberation Sans"; // [Liberation Sans, Liberation Serif, Liberation Mono]
// Bold
bold = true;
// Letter height (mm)
size = 10; // [5:1:30]
// Letter spacing
spacing = 1; // [0.8:0.05:1.5]

/* [Tag] */
// Text style
style = "raised"; // [raised:Raised, engraved:Engraved]
// Outline
shape = "rounded"; // [rounded:Rounded plate, outline:Follows the letters]
// Plate thickness (mm)
thickness = 3; // [1.5:0.5:8]
// Text depth (mm)
depth = 1.2; // [0.4:0.2:4]
// Margin around the text (mm)
margin = 4; // [2:1:12]
// Key ring hole
ring = true;
// Hole diameter (mm)
ring_d = 5; // [3:0.5:10]

/* [Hidden] */
$fn = 48;
fontname = bold ? str(font, ":style=Bold") : font;
hx = -(ring_d / 2 + 2 + margin / 2);

module letters() text(label, size = size, font = fontname, halign = "left", valign = "center", spacing = spacing);

module plate2d() {
  difference() {
    if (shape == "rounded")
      offset(r = margin) hull() {
        letters();
        if (ring) translate([hx, 0]) circle(d = ring_d + 4);
      }
    else
      offset(r = margin) union() {
        offset(r = 0.6) letters();
        if (ring) hull() {
          translate([hx, 0]) circle(d = ring_d + 4);
          translate([margin / 2, 0]) circle(d = ring_d + 4);
        }
      }
    if (ring) translate([hx, 0]) circle(d = ring_d);
  }
}

if (style == "raised") {
  linear_extrude(thickness) plate2d();
  translate([0, 0, thickness - 0.01]) linear_extrude(depth + 0.01) letters();
} else {
  difference() {
    linear_extrude(thickness) plate2d();
    translate([0, 0, thickness - min(depth, thickness - 0.6)]) linear_extrude(thickness) letters();
  }
}
