"""Butt hinge: print-in-place (one body, captive pin) or two leaves + separate pin."""
from __future__ import annotations

import math

from params import boolean, enum, integer, num

SPEC = {
    "kind": "hinge",
    "label": "Hinge",
    "description": ("Flat butt hinge with alternating knuckles and countersunk screw holes. Print-in-place "
                    "comes off the bed already assembled and moving (one body, the pin belongs to one leaf). "
                    "The pin version gives two leaves and a removable pin with a head."),
    "bodies": "print-in-place: leaf_a_with_pin + leaf_b interlocked (one 3MF object); pin: leaf_a, leaf_b, pin",
    "params": [
        enum("style", "Type", [("print_in_place", "Print-in-place (one piece)"),
                               ("pin", "Two leaves + separate pin")], "print_in_place"),
        num("length", "Hinge length (along the pin)", 20, 200, 60, 0.5),
        num("leaf_width", "Leaf width (from the pin axis)", 10, 80, 20, 0.5),
        num("thickness", "Leaf thickness", 2, 6, 3, 0.1,
            help="The knuckle diameter is 2 x thickness + 2 mm."),
        integer("knuckles", "Knuckles", 3, 15, 5, 2, help="Odd number; the outer knuckles belong to leaf A."),
        num("clearance", "Pin and knuckle clearance", 0.3, 0.6, 0.4, 0.05,
            help="0.3 for well tuned printers, 0.4-0.5 if parts fuse together."),
        integer("holes", "Screw holes per leaf", 0, 4, 2),
        num("hole_diameter", "Screw hole diameter", 2.5, 6, 3.5, 0.1),
        boolean("countersink", "Countersunk holes", True),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    L, w, t, c = p["length"], p["leaf_width"], p["thickness"], p["clearance"]
    R = t + 1.0                                 # knuckle radius
    rp = min(R / 2, R - c - 0.9)                # pin radius
    n = p["knuckles"]
    if n % 2 == 0:
        n += 1
    n_max = int((L + c) / (3.0 + c))
    if n_max % 2 == 0:
        n_max -= 1
    if n > n_max:
        n = max(3, n_max)
    if n != p["knuckles"]:
        ctx.note(f"Knuckle count set to {n} (odd, at least 3 mm long each).")
        p["knuckles"] = n
    if w < R + c + 2:
        w = R + c + 2
        ctx.note(f"Leaf width raised to {w:g} mm to clear the knuckles.")
        p["leaf_width"] = w
    seg = (L - (n - 1) * c) / n
    spans = [(i * (seg + c), i * (seg + c) + seg) for i in range(n)]
    a_spans = spans[0::2]
    b_spans = spans[1::2]
    zc = R                                      # pin axis height

    def leaf(sign: int, own, other, pin_hole: float | None, with_pin: bool):
        x0, x1 = (-w, 0.0) if sign < 0 else (0.0, w)
        body = cl.box(x0, 0, 0, x1, L, t)
        clear = [cl.cyl_y(R + c, y0 - c, y1 + c, 0, zc) for y0, y1 in other]
        body = cl.cut(body, *clear)
        knuck = [cl.cyl_y(R, y0, y1, 0, zc) for y0, y1 in own]
        body = cl.union(body, *knuck)
        if with_pin:
            body = cl.union(body, cl.cyl_y(rp, 0, L, 0, zc))
        tools = []
        if pin_hole:
            tools.append(cl.cyl_y(pin_hole, -1, L + 1, 0, zc))
        tools += _holes(cl, p, ctx, sign, L, w, t, R, c)
        if tools:
            body = cl.cut(body, *tools)
        return body

    if p["style"] == "print_in_place":
        a = leaf(-1, a_spans, b_spans, None, with_pin=True)
        b = leaf(1, b_spans, a_spans, rp + c, with_pin=False)
        # two interlocked solids that never touch: one object made of two parts in the 3MF
        ctx.single_object = "hinge"
        return [cl.finish(a, "leaf_a_with_pin"), cl.finish(b, "leaf_b")]

    a = cl.finish(leaf(-1, a_spans, b_spans, rp + 0.1, with_pin=False), "leaf_a")
    b = cl.finish(leaf(1, b_spans, a_spans, rp + c, with_pin=False), "leaf_b")
    b = cl.moved(b, x=2 * R + 6)
    # pin lying along Y with a small flat for bed adhesion, head at y < 0
    head_t = 1.2
    flat = 0.15 * rp
    pin = cl.union(cl.cyl_y(rp, 0, L, 0, rp - flat), cl.cyl_y(R, -head_t, 0.01, 0, rp - flat))
    pin = cl.cut(pin, cl.box(-R - 1, -head_t - 1, -2 * R, R + 1, L + 1, 0))
    pin = cl.on_bed(cl.finish(pin, "pin"))
    xb = cl.bbox(b)[3]
    pin = cl.moved(pin, x=xb + 6 + R, y=head_t)
    return [a, b, pin]


def _holes(cl, p: dict, ctx, sign: int, L: float, w: float, t: float, R: float, c: float) -> list:
    n = p["holes"]
    if n == 0:
        return []
    d = p["hole_diameter"]
    head = 2 * d if p["countersink"] else d
    x_lo = R + c + 0.8
    if w - x_lo < head + 1.2:
        ctx.note("Leaves too narrow for the screw holes; holes skipped.")
        return []
    xc = sign * (x_lo + w) / 2
    if p["countersink"] and (head - d) / 2 > t - 0.8:
        head = d + 2 * (t - 0.8)
    tools = []
    for i in range(n):
        y = L * (i + 0.5) / n
        if p["countersink"]:
            tools.append(cl.countersink_z(d, head, t, xc, y, 0, up=True))
        else:
            tools.append(cl.cyl_z(d / 2, -1, t + 1, xc, y))
    return tools
