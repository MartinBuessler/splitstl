"""L-bracket (angle bracket) with gussets and screw holes."""
from __future__ import annotations

import math

from params import boolean, enum, integer, num

SPEC = {
    "kind": "bracket",
    "label": "L-bracket",
    "description": ("90 degree angle bracket with a rounded bend, side or centre gussets and plain or "
                    "countersunk screw holes in both legs. Prints with the base leg on the bed."),
    "bodies": "bracket",
    "params": [
        num("leg_a", "Base leg length (X)", 15, 200, 40, 0.5),
        num("leg_b", "Upright leg height (Z)", 15, 200, 40, 0.5),
        num("width", "Width (Y)", 10, 150, 20, 0.5),
        num("thickness", "Thickness", 2, 12, 4, 0.1),
        num("bend_radius", "Inside bend radius", 0, 10, 2, 0.5),
        enum("gusset", "Gussets", [("sides", "Both sides"), ("center", "Centre"), ("none", "None")], "sides"),
        integer("holes", "Holes per leg", 0, 4, 2),
        num("hole_diameter", "Hole diameter", 2, 10, 4.5, 0.1, help="4.5 mm suits M4 or 4 mm wood screws."),
        boolean("countersink", "Countersunk holes", False),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl
    bd = cl.bd

    A, B, W, t = p["leg_a"], p["leg_b"], p["width"], p["thickness"]
    t = min(t, min(A, B) / 3)
    if t != p["thickness"]:
        ctx.note(f"Thickness limited to {t:g} mm (a third of the shorter leg).")
        p["thickness"] = t
    rf = min(p["bend_radius"], min(A, B) - t - 2)
    rf = max(rf, 0.0)
    if rf != p["bend_radius"]:
        ctx.note(f"Bend radius set to {rf:g} mm.")
        p["bend_radius"] = rf

    # L profile in the XZ plane (x along the base, z up), extruded along +Y
    pts = [(0, 0), (A, 0), (A, t), (t, t), (t, B), (0, B)]
    face = bd.Face(bd.Wire.make_polygon([(x, 0, z) for x, z in pts], close=True))
    body = bd.Solid.extrude(face, (0, W, 0))
    if rf > 0:
        inner = [e for e in body.edges() if _is_y_edge(e, t, t)]
        outer = [e for e in body.edges() if _is_y_edge(e, 0, 0)]
        body = cl.one(body.fillet(rf, inner), "bracket")
        outer = [e for e in body.edges() if _is_y_edge(e, 0, 0)]
        body = cl.one(body.fillet(rf + t if rf + t < min(A, B) - 1 else t, outer), "bracket")

    # gussets
    g = max(3.0, 0.6 * (min(A, B) - t))
    gt = min(t, W / 4)
    gusset_y = []
    if p["gusset"] == "sides":
        gusset_y = [(0, gt), (W - gt, W)]
    elif p["gusset"] == "center":
        gusset_y = [(W / 2 - gt / 2, W / 2 + gt / 2)]
    adds = []
    for y0, y1 in gusset_y:
        tri = [(t - 0.5, t - 0.5), (t + g, t - 0.5), (t + g, t), (t, t + g), (t - 0.5, t + g)]
        f = bd.Face(bd.Wire.make_polygon([(x, y0, z) for x, z in tri], close=True))
        adds.append(bd.Solid.extrude(f, (0, y1 - y0, 0)))
    if adds:
        body = cl.union(body, *adds)

    # holes
    n = p["holes"]
    tools = []
    if n:
        d = p["hole_diameter"]
        head = 2 * d if p["countersink"] else d
        if p["countersink"] and (head - d) / 2 > t - 1.0:
            head = d + 2 * (t - 1.0)
        # rows across the width that stay clear of the gussets
        if p["gusset"] == "center":
            free = (W - gt) / 2
            rows = [free / 2, W - free / 2]
            clear = free >= head + 1.0
        elif p["gusset"] == "sides":
            rows = [W / 2]
            clear = W - 2 * gt >= head + 1.0
        else:
            rows = [W / 2]
            clear = W >= head + 2.0
        if not clear:
            ctx.note("Holes placed beyond the gussets (not enough width beside them).")
        start = t + rf + head / 2 + 1.0
        if not clear and gusset_y:
            start = max(start, t + g + head / 2 + 1.0)
        positions_a = _spread(start, A - head / 2 - 2.0, n)
        positions_b = _spread(start, B - head / 2 - 2.0, n)
        if len(positions_a) < n or len(positions_b) < n:
            ctx.note("Not every hole fits on the legs; some were left out.")
        for x in positions_a:
            for y in rows:
                if p["countersink"]:
                    tools.append(cl.countersink_z(d, head, t, x, y, 0, up=True))
                else:
                    tools.append(cl.cyl_z(d / 2, -1, t + 1, x, y))
        for z in positions_b:
            for y in rows:
                tools.append(cl.cyl_x(d / 2, -1, t + 1, y, z))
                if p["countersink"]:
                    depth = (head - d) / 2
                    cone = bd.Solid.make_cone(d / 2, head / 2 + 1, depth + 1,
                                              bd.Plane((t - depth, y, z), (0, 1, 0), (1, 0, 0)))
                    tools.append(cone)
    if tools:
        body = cl.cut(body, *tools)
    return [cl.finish(body, "bracket")]


def _is_y_edge(e, x: float, z: float) -> bool:
    c = e.center()
    a, b = e.position_at(0), e.position_at(1)
    return abs(a.X - b.X) < 1e-6 and abs(a.Z - b.Z) < 1e-6 and abs(c.X - x) < 1e-6 and abs(c.Z - z) < 1e-6


def _spread(lo: float, hi: float, n: int) -> list[float]:
    if n <= 0 or hi < lo:
        return []
    if n == 1:
        return [(lo + hi) / 2]
    # keep holes at least 2 diameters apart; drop extras that do not fit
    while n > 1 and (hi - lo) / (n - 1) < 4.0:
        n -= 1
    if n == 1:
        return [(lo + hi) / 2]
    return [lo + i * (hi - lo) / (n - 1) for i in range(n)]
