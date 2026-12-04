"""Electronics enclosure: box + lid (screw or snap), bosses, vents, PCB standoffs, cut-outs."""
from __future__ import annotations

import math

from params import boolean, enum, items, num

_CUTOUT_ITEM = [
    enum("shape", "Shape", [("usbc", "USB-C"), ("round", "Round hole"), ("rect", "Rectangle")], "usbc"),
    num("x", "Horizontal offset from face centre (seen from outside, + = right)", -150, 150, 0, 0.5),
    num("z", "Centre height above the inside floor", 0, 200, 6, 0.5),
    num("w", "Width or diameter (0 = standard size)", 0, 100, 0, 0.1,
        help="USB-C 12 x 6.5 mm (fits cable plugs), round 8 mm, rectangle 10 x 6 mm."),
    num("h", "Height (0 = standard size, ignored for round holes)", 0, 100, 0, 0.1),
]

SPEC = {
    "kind": "enclosure",
    "label": "Electronics enclosure",
    "description": ("Project box with a screw-down or snap-fit lid for electronics. Inside size in mm, "
                    "rounded corners, M3 screw bosses, optional vent slots, PCB standoffs and cut-outs "
                    "(USB-C, round, rectangular) on one face. Box and lid are laid out side by side, "
                    "both in print orientation without supports."),
    "bodies": "box, lid",
    "params": [
        num("inner_width", "Inside width (X)", 20, 300, 80, 0.5),
        num("inner_depth", "Inside depth (Y)", 20, 300, 60, 0.5),
        num("inner_height", "Inside height (Z)", 10, 200, 30, 0.5),
        num("wall", "Wall thickness", 1.2, 5, 2, 0.1),
        num("corner_radius", "Outer corner radius", 0, 20, 3, 0.5),
        enum("lid_type", "Lid", [("screw", "Screwed (4 x M3 into corner bosses)"),
                                 ("snap", "Snap-fit")], "screw"),
        num("lid_clearance", "Lid fit clearance", 0.1, 0.5, 0.2, 0.05),
        enum("vents", "Ventilation slots", [("none", "None"), ("sides", "On two side walls"),
                                           ("lid", "In the lid")], "none"),
        boolean("pcb_mounts", "PCB standoffs (4 x M3)", False),
        num("pcb_spacing_x", "PCB hole spacing X", 10, 290, 58, 0.1, visible_if={"pcb_mounts": True},
            help="Raspberry Pi 4/5: 58 x 49 mm. Arduino Uno: 50.8 x 48.3 mm (approximation, 4 holes)."),
        num("pcb_spacing_y", "PCB hole spacing Y", 10, 290, 49, 0.1, visible_if={"pcb_mounts": True}),
        num("pcb_height", "PCB standoff height", 2, 30, 5, 0.5, visible_if={"pcb_mounts": True}),
        enum("cutout_face", "Face with cut-outs", [("front", "Front (-Y)"), ("back", "Back (+Y)"),
                                                   ("left", "Left (-X)"), ("right", "Right (+X)")], "front"),
        items("cutouts", "Cut-outs", _CUTOUT_ITEM, 8, [{"shape": "usbc", "x": 0, "z": 6, "w": 0, "h": 0}],
              help="Up to 8 holes on the chosen face. Positions are clamped inside the wall."),
    ],
}

BOSS_R = 3.5
PILOT_R = 1.25      # M3 self-tapping into plastic
LID_HOLE_R = 1.7    # M3 clearance
STANDOFF_R = 3.0
_DEFAULT_SIZE = {"usbc": (12.0, 6.5), "round": (8.0, 8.0), "rect": (10.0, 6.0)}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    iw, idp, ih, wall = p["inner_width"], p["inner_depth"], p["inner_height"], p["wall"]
    c = p["lid_clearance"]
    W, D, H = iw + 2 * wall, idp + 2 * wall, ih + wall
    r_out = min(p["corner_radius"], min(W, D) / 2 - 1)
    if r_out < p["corner_radius"]:
        ctx.note(f"Corner radius reduced to {r_out:g} mm to fit the box.")
        p["corner_radius"] = r_out
    r_in = max(r_out - wall, 0.0)
    screw = p["lid_type"] == "screw"

    # lid lip (goes down inside the box opening)
    lip_t = max(1.2, min(1.6, min(iw, idp) / 6))
    lip_h = min(6.0, max(3.0, ih * 0.35)) if not screw else min(3.0, ih / 3)

    # ---------------------------------------------------------------- box
    outer = cl.prism(cl.rrect_face(W, D, r_out), 0, H)
    cavity = cl.prism(cl.rrect_face(iw, idp, r_in), wall, H + 1)
    box = cl.cut(outer, cavity)
    adds, tools = [], []

    rb = min(BOSS_R, iw / 4, idp / 4)
    boss_xy = []
    if screw:
        k = (r_in - 0.8 * rb) / math.sqrt(2)
        bx, by = iw / 2 - r_in + k, idp / 2 - r_in + k
        boss_xy = [(sx * bx, sy * by) for sx in (-1, 1) for sy in (-1, 1)]
        bosses = [cl.cyl_z(rb, wall - 0.5, H, x, y) for x, y in boss_xy]
        clip = cl.prism(cl.rrect_face(iw, idp, r_in), wall - 0.5, H)
        adds += cl.solids_of(cl.inter(cl.union(bosses[0], *bosses[1:]), clip))
        depth = min(ih - 1, 12.0)
        tools += [cl.cyl_z(PILOT_R, H - depth, H + 1, x, y) for x, y in boss_xy]

    if p["pcb_mounts"]:
        sx = min(p["pcb_spacing_x"], iw - 2 * STANDOFF_R - 1)
        sy = min(p["pcb_spacing_y"], idp - 2 * STANDOFF_R - 1)
        ph = min(p["pcb_height"], max(2.0, ih - lip_h - 2))
        if (sx, sy, ph) != (p["pcb_spacing_x"], p["pcb_spacing_y"], p["pcb_height"]):
            ctx.note("PCB standoffs adjusted to fit inside the box.")
            p["pcb_spacing_x"], p["pcb_spacing_y"], p["pcb_height"] = sx, sy, ph
        for x in (-sx / 2, sx / 2):
            for y in (-sy / 2, sy / 2):
                adds.append(cl.cyl_z(STANDOFF_R, wall - 0.5, wall + ph, x, y))
                tools.append(cl.cyl_z(PILOT_R, wall + ph - min(ph + 0.5, 8), wall + ph + 1, x, y))

    face = p["cutout_face"]
    vent_axis = "x" if face in ("front", "back") else "y"
    if p["vents"] == "sides":
        tools += _side_vents(cl, vent_axis, iw, idp, ih, wall, r_in, rb if screw else 0, lip_h)

    tools += _cutouts(cl, p, ctx, face, iw, idp, ih, wall, r_in, rb if screw else 0, lip_h)

    if not screw:
        # snap grooves along the two longer walls + a fingernail notch at the front rim
        tools += _snap_beads(cl, iw, idp, wall, r_in, H - _bead_offset(lip_h), grow=0.15, extra_h=0.3,
                             b=_bead_b(wall) + 0.1, inside=False)
        tools.append(cl.box(-5, -D / 2 - 1, H - 1.2, 5, -D / 2 + wall / 2, H + 1))

    if adds:
        box = cl.union(box, *adds)
    box = cl.finish(cl.cut(box, *tools), "box")

    # ---------------------------------------------------------------- lid (printed top face down)
    lid = cl.prism(cl.rrect_face(W, D, r_out), 0, wall)
    lw, ld = iw - 2 * c, idp - 2 * c
    r_l = max(r_in - c, 0.0)
    lip = cl.cut(cl.prism(cl.rrect_face(lw, ld, r_l), wall - 0.5, wall + lip_h),
                 cl.prism(cl.rrect_face(lw - 2 * lip_t, ld - 2 * lip_t, max(r_l - lip_t, 0)), wall - 1,
                          wall + lip_h + 1))
    ladds, ltools = [lip], []
    if screw:
        ltools += [cl.cyl_z(rb + c + 0.3, wall + 0.01, wall + lip_h + 1, x, y) for x, y in boss_xy]
        for x, y in boss_xy:
            if wall >= 2.2:
                ltools.append(cl.countersink_z(2 * LID_HOLE_R, 6.4, wall, x, y, 0, up=False))
            else:
                ltools.append(cl.cyl_z(LID_HOLE_R, -1, wall + 1, x, y))
    else:
        z_b = wall + _bead_offset(lip_h)
        ladds += _snap_beads(cl, lw, ld, wall, r_l, z_b, grow=0.0, extra_h=0.0, b=_bead_b(wall), inside=True)
    if p["vents"] == "lid":
        ltools += _lid_vents(cl, iw, idp, wall, lip_t, c)
    lid = cl.union(lid, *ladds)
    if ltools:
        lid = cl.cut(lid, *ltools)
    lid = cl.finish(lid, "lid")
    lid = cl.moved(lid, x=W + cl.GAP)
    return [box, lid]


def _bead_b(wall: float) -> float:
    return max(0.3, min(0.5, wall - 0.9))


def _bead_offset(lip_h: float) -> float:
    """Distance from the lid plate (box rim) to the bead centre."""
    return lip_h - 0.6 - 0.6


def _snap_beads(cl, w: float, d: float, wall: float, r: float, zc: float, grow: float, extra_h: float,
                b: float, inside: bool) -> list:
    """Trapezoid ridges (lid, inside=True, on the lip) or grooves (box) along the two longer
    sides. Ridges cover the middle 60% of the side, grooves the whole straight part."""
    hb = 1.2 + extra_h
    long_x = w >= d
    side_len = (w if long_x else d)
    half = side_len * 0.3 if inside else max(side_len / 2 - r, side_len * 0.3)
    across = (d if long_x else w) / 2 + grow
    out = []
    for sgn in (-1, 1):
        # profile in (n, z): n = outward distance from the side face
        n0 = -0.3
        prof = [(n0, zc - hb / 2), (0, zc - hb / 2), (b, zc - hb / 2 + b), (b, zc + hb / 2 - b),
                (0, zc + hb / 2), (n0, zc + hb / 2)]
        if long_x:
            pts = [(sgn * (across + n), z) for n, z in prof]
            face = cl.bd.Face(cl.bd.Wire.make_polygon([(-half, y, z) for y, z in pts], close=True))
            out.append(cl.bd.Solid.extrude(face, (2 * half, 0, 0)))
        else:
            pts = [(sgn * (across + n), z) for n, z in prof]
            face = cl.bd.Face(cl.bd.Wire.make_polygon([(x, -half, z) for x, z in pts], close=True))
            out.append(cl.bd.Solid.extrude(face, (0, 2 * half, 0)))
    return out


def _side_vents(cl, axis: str, iw: float, idp: float, ih: float, wall: float, r_in: float, rb: float,
                lip_h: float) -> list:
    length = idp if axis == "x" else iw          # inner length of the vented walls
    hv = min(ih * 0.5, 30.0, ih - lip_h - 3)
    if hv < 4:
        return []
    zc = wall + (ih - lip_h) / 2
    span = length * 0.6
    n = int(span // 5)
    if n < 1:
        return []
    tools = []
    for i in range(n):
        u = (i - (n - 1) / 2) * 5
        f = cl.slot_face(hv, 2.0, cx=u, cy=zc, angle=90)
        if axis == "x":
            tools.append(cl.wall_tool(f, "x", -iw / 2 - wall - 1, wall + 1.5))
            tools.append(cl.wall_tool(f, "x", iw / 2 - 0.5, wall + 1.5))
        else:
            tools.append(cl.wall_tool(f, "y", -idp / 2 - wall - 1, wall + 1.5))
            tools.append(cl.wall_tool(f, "y", idp / 2 - 0.5, wall + 1.5))
    return tools


def _lid_vents(cl, iw: float, idp: float, wall: float, lip_t: float, c: float) -> list:
    slot_l = min(iw * 0.6, iw - 2 * lip_t - 8)
    rows = int((idp * 0.5) // 5)
    if slot_l < 6 or rows < 1:
        return []
    out = []
    for i in range(rows):
        y = (i - (rows - 1) / 2) * 5
        out.append(cl.prism(cl.slot_face(slot_l, 2.0, cx=0, cy=y), -1, wall + 1))
    return out


def _cutouts(cl, p: dict, ctx, face: str, iw: float, idp: float, ih: float, wall: float, r_in: float,
             rb: float, lip_h: float) -> list:
    tools = []
    face_len = iw if face in ("front", "back") else idp
    margin = max(r_in, 2 * rb) + 1
    top_limit = ih - lip_h - 1
    kept = []
    for i, co in enumerate(p["cutouts"]):
        shape = co["shape"]
        dw, dh = _DEFAULT_SIZE[shape]
        w = co["w"] or dw
        h = (co["h"] or dh) if shape != "round" else w
        w = min(w, face_len - 2 * margin)
        h = min(h, top_limit - 1)
        if w < 1 or h < 1:
            ctx.note(f"Cut-out {i + 1} does not fit on the {face} face and was skipped.")
            continue
        x = max(min(co["x"], face_len / 2 - margin - w / 2), -(face_len / 2 - margin - w / 2))
        z = max(min(co["z"], top_limit - h / 2), h / 2 + 0.5)
        if (abs(x - co["x"]) > 1e-6 or abs(z - co["z"]) > 1e-6 or (co["w"] and abs(w - co["w"]) > 1e-6)
                or (co["h"] and shape != "round" and abs(h - co["h"]) > 1e-6)):
            ctx.note(f"Cut-out {i + 1} was moved or resized to stay inside the wall.")
        kept.append({"shape": shape, "x": round(x, 3), "z": round(z, 3), "w": round(w, 3),
                     "h": round(h, 3)})
        u = {"front": x, "back": -x, "left": -x, "right": x}[face]
        v = wall + z
        if shape == "usbc":
            f = cl.slot_face(w, h, cx=u, cy=v)
        elif shape == "round":
            f = cl.circle_face(w / 2, u, v)
        else:
            f = cl.rrect_face(w, h, min(0.5, h / 4), u, v)
        if face == "front":
            tools.append(cl.wall_tool(f, "y", -idp / 2 - wall - 1, wall + 1.5))
        elif face == "back":
            tools.append(cl.wall_tool(f, "y", idp / 2 - 0.5, wall + 1.5))
        elif face == "left":
            tools.append(cl.wall_tool(f, "x", -iw / 2 - wall - 1, wall + 1.5))
        else:
            tools.append(cl.wall_tool(f, "x", iw / 2 - 0.5, wall + 1.5))
    p["cutouts"] = kept
    return tools
