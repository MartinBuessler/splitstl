"""Control knob for D-shaft or round shaft (potentiometers, encoders, motors)."""
from __future__ import annotations

import math

from params import boolean, enum, integer, num

SPEC = {
    "kind": "knob",
    "label": "Control knob",
    "description": ("Knob for potentiometers, rotary encoders and small motor shafts: D-shaft or round "
                    "shaft bore with a press-fit allowance, fluted grip, chamfered top, pointer line and "
                    "an optional M3 set-screw hole. Prints bore-down without supports."),
    "bodies": "knob",
    "params": [
        enum("shaft", "Shaft type", [("d", "D-shaft (one flat)"), ("round", "Round shaft")], "d"),
        num("shaft_diameter", "Shaft diameter", 2, 12, 6, 0.05),
        num("flat", "Across-flat size (D-shaft)", 1, 12, 4.5, 0.05, visible_if={"shaft": ["d"]},
            help="Distance from the flat to the opposite side. 6 mm pot shafts: 4.5 mm."),
        num("fit", "Bore allowance (radial)", 0, 0.4, 0.1, 0.01,
            help="0.05-0.1 for a press fit, 0.15-0.2 for a sliding fit with a set screw."),
        num("shaft_depth", "Bore depth", 4, 30, 12, 0.5),
        num("diameter", "Knob diameter", 10, 80, 25, 0.5),
        num("height", "Knob height", 8, 50, 16, 0.5),
        integer("ridges", "Grip ridges (0 = smooth)", 0, 60, 24),
        boolean("pointer", "Pointer line on top", True),
        boolean("set_screw", "M3 set-screw hole", False),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    d = p["shaft_diameter"]
    fit = p["fit"]
    D = max(p["diameter"], d + 6)
    if D != p["diameter"]:
        ctx.note(f"Knob diameter raised to {D:g} mm (at least shaft + 6 mm).")
        p["diameter"] = D
    H = p["height"]
    R = D / 2
    ch = min(1.0, H * 0.08, R * 0.1)
    pointer = p["pointer"]
    top_keep = 1.5 + (0.8 if pointer else 0)
    depth = min(p["shaft_depth"], H - top_keep)
    if depth != p["shaft_depth"]:
        ctx.note(f"Bore depth limited to {depth:g} mm to keep a closed top.")
        p["shaft_depth"] = depth
    flat = None
    if p["shaft"] == "d":
        flat = min(max(p["flat"], 0.5 * d), d - 0.2)
        if abs(flat - p["flat"]) > 1e-9:
            ctx.note(f"Across-flat size set to {flat:g} mm (between half and full shaft diameter).")
            p["flat"] = flat

    # body: fluted prism intersected with a revolved envelope (bottom and top chamfers)
    n = p["ridges"]
    body = cl.cyl_z(R, 0, H)
    if n > 0:
        rf = min(2.5, max(0.4, math.pi * D / n * 0.25))
        rc = R + rf * 0.2
        flutes = [cl.cyl_z(rf, -1, H + 1, rc * math.cos(2 * math.pi * (i + 0.5) / n),
                           rc * math.sin(2 * math.pi * (i + 0.5) / n)) for i in range(n)]
        body = cl.cut(body, *flutes)
    env = cl.revolve_rz([(0, 0), (R - 0.4, 0), (R + 0.6, 1.0), (R + 0.6, H - ch - 0.6),
                         (R - ch, H), (0, H)])
    body = cl.inter(body, env)

    tools = []
    rb = d / 2 + fit
    bore = cl.cyl_z(rb, -1, depth)
    if flat is not None:
        y_flat = flat - d / 2 + fit       # flat at +Y
        bore = cl.cut(bore, cl.box(-rb - 1, y_flat, -2, rb + 1, rb + 1, depth + 1))
    # small cone on top of the bore: printable ceiling, no support needed
    bore = cl.union(bore, cl.cone_z(rb, 0.3, depth, depth + rb * 0.7))
    if flat is not None:
        bore = cl.cut(bore, cl.box(-rb - 1, flat - d / 2 + fit, depth - 0.01, rb + 1, rb + 1, depth + rb + 1))
    tools.append(bore)
    tools.append(cl.cone_z(rb + 0.6, rb - 0.01, -0.01, 0.61))  # entry chamfer
    if p["set_screw"]:
        if R - rb < 3:
            ctx.note("Knob wall too thin for a set screw; hole skipped.")
            p["set_screw"] = False
        else:
            zc = max(2.0, min(depth / 2, depth - 2.0))
            tools.append(cl.cyl_y(1.25, 0, R + 1, 0, zc))   # M3 pilot from the flat side (+Y)
    if pointer:
        tools.append(cl.box(-0.6, R * 0.25, H - 0.8, 0.6, R + 2, H + 1))
    body = cl.cut(body, *tools)
    return [cl.finish(body, "knob")]
