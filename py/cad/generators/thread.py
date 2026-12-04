"""Metric ISO bolt, nut and threaded rod (ISO 68-1 profile, ISO 261 pitches)."""
from __future__ import annotations

import math

from params import boolean, enum, num

_SIZES = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M14", "M16", "M18", "M20", "M22", "M24", "M27", "M30"]
MAX_TURNS = 120  # thread turns per part, keeps the worst case well under the time limit

SPEC = {
    "kind": "thread",
    "label": "Metric bolt, nut and threaded rod",
    "description": ("ISO metric bolt (hex, socket or knurled thumb head), matching hex nut, or threaded rod, "
                    "M3 to M30 with coarse or fine ISO pitch and a printing clearance. Bolts and rods print "
                    "standing up, nuts flat."),
    "bodies": "bolt and/or nut, or rod",
    "params": [
        enum("part", "Part", [("bolt_and_nut", "Bolt + nut"), ("bolt", "Bolt"), ("nut", "Nut"),
                              ("rod", "Threaded rod")], "bolt_and_nut"),
        enum("size", "Thread size", [(s, s) for s in _SIZES], "M8"),
        enum("pitch", "Pitch", [("coarse", "ISO coarse (standard)"), ("fine", "ISO fine")], "coarse"),
        num("length", "Length", 4, 150, 20, 0.5,
            help="Threaded length under the head (bolt) or total length (rod). Limited to 120 thread turns.",
            visible_if={"part": ["bolt_and_nut", "bolt", "rod"]}),
        enum("head", "Head", [("hex", "Hex (ISO 4017)"), ("socket", "Round socket head (ISO 4762)"),
                              ("thumb", "Knurled thumb head")], "hex",
             visible_if={"part": ["bolt_and_nut", "bolt"]}),
        num("clearance", "Print clearance per part (radial)", 0, 0.5, 0.15, 0.01,
            help="Moves external threads inward and internal threads outward. 0.1-0.2 suits most FDM printers."),
        enum("hand", "Thread hand", [("right", "Right-hand"), ("left", "Left-hand")], "right"),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    iso = cl.iso(p["size"])
    d = iso["d"]
    pitch = iso["pitch_fine"] if p["pitch"] == "fine" else iso["pitch_coarse"]
    c = p["clearance"]
    hand = p["hand"]
    part = p["part"]

    max_len = min(150.0, MAX_TURNS * pitch)
    if p["length"] > max_len:
        ctx.note(f"Length limited to {max_len:g} mm ({MAX_TURNS} thread turns) for {p['size']}x{pitch:g}.")
        p["length"] = max_len
    min_len = max(4.0, (3.0 if part == "rod" else 1.5) * pitch)
    if part != "nut" and p["length"] < min_len:
        ctx.note(f"Length raised to {min_len:g} mm (shortest useful thread for {p['size']}x{pitch:g}).")
        p["length"] = min_len
    length = p["length"]
    if d <= 4 and c < 0.1:
        ctx.note("M3/M4 threads need a fine nozzle; keep the clearance at 0.1 mm or more on FDM printers.")
    if part in ("bolt", "bolt_and_nut") and p["head"] == "socket" and iso["socket"] < 3:
        ctx.note("A hex key socket this small rarely prints cleanly; a hex or thumb head is more reliable.")

    bodies = []
    if part in ("bolt", "bolt_and_nut"):
        bodies.append(_bolt(cl, p["head"], iso, d, pitch, length, c, hand))
    if part in ("nut", "bolt_and_nut"):
        nut = _nut(cl, iso, d, pitch, c, hand)
        if bodies:
            bx = cl.bbox(bodies[0])
            nx = cl.bbox(nut)
            nut = cl.moved(nut, x=bx[3] + cl.GAP - nx[0])
        bodies.append(nut)
    if part == "rod":
        rod = cl.external_thread(d, pitch, length, c, hand, ends=("chamfer", "chamfer"))
        bodies.append(cl.finish(rod, "rod"))
    return bodies


def _bolt(cl, head: str, iso: dict, d: float, pitch: float, length: float, c: float, hand: str):
    if head == "hex":
        k = iso["k"]
        hb = cl.prism(cl.hex_face(iso["s"]), 0, k)
        hb = cl.one(cl.inter(hb, cl.nut_chamfer_body(iso["s"], k, both=True)), "head")
    elif head == "socket":
        k = d
        dk = iso["dk"]
        ch = min(0.08 * dk, 1.0)
        hb = cl.revolve_rz([(0, 0), (dk / 2 - ch, 0), (dk / 2, ch), (dk / 2, k), (0, k)])
        key = iso["socket"] + 0.15
        depth = min(0.6 * k, k - 1.2)
        sock = cl.prism(cl.hex_face(key), -1, depth)
        # cone at the bottom of the socket keeps the hole printable without support
        tip = cl.cone_z(cl.hex_corners(key) / 2, 0.01, depth, depth + cl.hex_corners(key) / 2)
        hb = cl.cut(hb, cl.one(sock.fuse(tip)))
        hb = cl.one(hb, "head")
    else:  # thumb
        dk = max(2.2 * d, 8.0)
        k = max(0.6 * d, 3.0)
        ch = min(0.6, k / 4)
        hb = cl.revolve_rz([(0, 0), (dk / 2 - ch, 0), (dk / 2, ch), (dk / 2, k - ch), (dk / 2 - ch, k), (0, k)])
        n = max(12, int(math.pi * dk / 2.2))
        rf = min(0.6, math.pi * dk / n * 0.22)
        flutes = [cl.cyl_z(rf, -1, k + 1, (dk / 2 + rf * 0.25) * math.cos(2 * math.pi * i / n),
                           (dk / 2 + rf * 0.25) * math.sin(2 * math.pi * i / n)) for i in range(n)]
        hb = cl.one(cl.cut(hb, *flutes), "head")
    shaft = cl.external_thread(d, pitch, length, c, hand, ends=("raw", "chamfer"))
    shaft = shaft.moved(cl.bd.Location((0, 0, k)))
    neck = cl.cyl_z(cl.thread_minor_radius(d, pitch) - c + 0.03, k * 0.5, k + 0.3)
    return cl.finish(cl.union(hb, shaft, neck), "bolt")


def _nut(cl, iso: dict, d: float, pitch: float, c: float, hand: str):
    s, m = iso["s"], iso["m"]
    body = cl.prism(cl.hex_face(s), 0, m)
    body = cl.one(cl.inter(body, cl.nut_chamfer_body(s, m, both=True)), "nut")
    body = cl.add_internal_thread(body, d, pitch, 0, m, c, hand)
    return cl.finish(body, "nut")
