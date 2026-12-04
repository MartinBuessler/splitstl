"""Standoffs and spacers: hex or round, plain/pilot/insert/threaded hole, optional male stud."""
from __future__ import annotations

import math

from params import boolean, enum, integer, num

_SCREWS = ["M2", "M2.5", "M3", "M4", "M5", "M6", "M8"]

SPEC = {
    "kind": "standoff",
    "label": "Standoff / spacer",
    "description": ("PCB standoff or spacer, hex or round, with a clearance hole, a pilot hole for "
                    "self-tapping screws, heat-set insert pockets or a modelled ISO thread, and an optional "
                    "threaded male stud (male-female standoff). Several copies can be laid out at once."),
    "bodies": "standoff_1 ... standoff_n",
    "params": [
        enum("shape", "Shape", [("hex", "Hexagon"), ("round", "Round")], "hex"),
        enum("screw", "Screw size", [(s, s) for s in _SCREWS], "M3"),
        num("outer", "Across flats / diameter", 4, 40, 6, 0.1,
            help="Raised automatically when the hole needs more wall."),
        num("length", "Length", 2, 150, 10, 0.5),
        enum("hole", "Hole", [("clearance", "Clearance (spacer)"), ("pilot", "Pilot for self-tapping screw"),
                              ("insert", "Heat-set insert pockets"), ("thread", "Modelled ISO thread"),
                              ("none", "Solid")], "pilot",
             help="Threads M2/M2.5 are too fine for FDM printing: a pilot hole is used instead."),
        boolean("male", "Male threaded stud on top", False, help="M3 and larger."),
        num("stud_length", "Stud length", 3, 30, 6, 0.5, visible_if={"male": True}),
        num("clearance", "Thread print clearance (radial)", 0, 0.5, 0.15, 0.01,
            visible_if={"hole": ["thread"]}),
        integer("count", "Copies", 1, 16, 1),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    iso = cl.iso(p["screw"])
    d = iso["d"]
    L = p["length"]
    hole = p["hole"]
    male = p["male"]
    c = p["clearance"]
    if hole == "thread" and d < 3:
        ctx.note(f"{p['screw']} threads are too fine to print: pilot hole used instead.")
        hole = p["hole"] = "pilot"
    if hole == "insert" and not iso["insert_d"]:
        ctx.note(f"No common heat-set insert for {p['screw']}: pilot hole used instead.")
        hole = p["hole"] = "pilot"
    if male and d < 3:
        ctx.note(f"A printed {p['screw']} stud would be too weak: stud removed.")
        male = p["male"] = False

    hole_r = {"clearance": iso["clearance"] / 2, "pilot": iso["pilot"] / 2, "insert": iso["insert_d"] / 2,
              "thread": d / 2 + c + 0.2, "none": 0.0}[hole]
    min_outer = 2 * hole_r + 2.4 if hole != "none" else 0
    if male:
        min_outer = max(min_outer, d + 2.0)
    outer = max(p["outer"], min_outer)
    if outer > p["outer"] + 1e-9:
        outer = math.ceil(outer * 10) / 10
        ctx.note(f"Outer size raised to {outer:g} mm to keep at least 1.2 mm of wall.")
        p["outer"] = outer

    face = cl.hex_face(outer) if p["shape"] == "hex" else cl.circle_face(outer / 2)
    body = cl.prism(face, 0, L)
    stud_len = p["stud_length"] if male else 0.0

    # hole depth: through, or blind from the bottom when there is a stud
    if male:
        z_top = max(0.6 * L, L - max(1.5, 0.5 * d)) if L > 4 else 0
        open_top = False
    else:
        z_top = L
        open_top = True
    if hole != "none" and z_top > 0.5:
        if hole == "thread":
            body = cl.add_internal_thread(body, d, iso["pitch_coarse"], 0, z_top, c, open_bottom=True,
                                          open_top=open_top)
        elif hole == "insert":
            ins_d, ins_l = iso["insert_d"], iso["insert_depth"]
            tools = [cl.cyl_z(iso["pilot"] / 2, -1, z_top + (1 if open_top else 0))]
            if not open_top:                      # male: one pocket from the bottom
                tools.append(cl.cyl_z(ins_d / 2, -1, min(ins_l, z_top)))
            elif L >= 2 * ins_l + 1:              # pockets at both ends
                tools += [cl.cyl_z(ins_d / 2, -1, ins_l), cl.cyl_z(ins_d / 2, L - ins_l, L + 1)]
            elif L >= ins_l + 1:                  # one pocket from the top
                tools.append(cl.cyl_z(ins_d / 2, L - ins_l, L + 1))
            else:                                 # shorter than an insert: plain sleeve
                tools.append(cl.cyl_z(ins_d / 2, -1, L + 1))
            body = cl.cut(body, *tools)
        else:
            body = cl.cut(body, cl.cyl_z(hole_r, -1, z_top + (1 if open_top else 0)))
    if male:
        stud = cl.external_thread(d, iso["pitch_coarse"], stud_len, c, ends=("raw", "chamfer"))
        stud = stud.moved(cl.bd.Location((0, 0, L)))
        neck = cl.cyl_z(cl.thread_minor_radius(d, iso["pitch_coarse"]) - c + 0.03, L - 0.5, L + 0.3)
        body = cl.union(body, stud, neck)
    one = cl.finish(body, "standoff_1")

    n = p["count"]
    if n == 1:
        return [one]
    cols = math.ceil(math.sqrt(n))
    bb = cl.bbox(one)
    pitch_x = (bb[3] - bb[0]) + 4
    pitch_y = (bb[4] - bb[1]) + 4
    out = []
    for i in range(n):
        r, k = divmod(i, cols)
        s = cl.moved(one, x=k * pitch_x, y=r * pitch_y)
        s.label = f"standoff_{i + 1}"
        out.append(s)
    return out
