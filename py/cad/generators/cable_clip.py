"""Snap-in cable clip for one or several cables, screw tabs or adhesive pad."""
from __future__ import annotations

from params import enum, integer, num

SPEC = {
    "kind": "cable_clip",
    "label": "Cable clip",
    "description": ("Snap-in clip for 1 to 6 cables side by side, mounted with one or two screws or with "
                    "double-sided tape. Prints flat on its side, so the C-shaped jaws flex along the layers "
                    "and do not snap."),
    "bodies": "clip",
    "params": [
        num("cable_diameter", "Cable diameter", 2, 20, 6, 0.1),
        integer("cables", "Number of cables", 1, 6, 1),
        num("wall", "Wall thickness", 1.2, 4, 2, 0.1),
        num("width", "Clip width (along the cable)", 5, 30, 10, 0.5),
        enum("mount", "Mounting", [("one_tab", "One screw tab"), ("two_tabs", "Two screw tabs"),
                                   ("adhesive", "Adhesive pad (no hole)")], "one_tab"),
        num("hole_diameter", "Screw hole diameter", 2.5, 5, 3.5, 0.1),
    ],
}


def build(p: dict, ctx) -> list:
    import cadlib as cl

    d, n, w, width = p["cable_diameter"], p["cables"], p["wall"], p["width"]
    hd = p["hole_diameter"]
    mount = p["mount"]
    if mount != "adhesive" and width < 2 * hd + 2:
        width = 2 * hd + 2
        ctx.note(f"Clip width raised to {width:g} mm to fit the screw head.")
        p["width"] = width
    ri = d / 2
    R = ri + w
    pitch = 2 * ri + w
    yc = R - 0.4
    xs = [i * pitch for i in range(n)]
    tab = 2 * hd + 3 if mount != "adhesive" else 3.0
    x0 = xs[0] - R - (tab if mount in ("one_tab", "two_tabs", "adhesive") else 0)
    x1 = xs[-1] + R + (tab if mount in ("two_tabs", "adhesive") else 0)
    base_t = w                     # the cable bores dip 0.4 mm into the base (no tangent faces)
    body = cl.box(x0, -1, 0, x1, base_t, width)
    rings = [cl.cyl_z(R, 0, width, x, yc) for x in xs]
    body = cl.union(body, *rings)
    gap = max(1.0, 0.75 * d)
    tools = [cl.cyl_z(ri, -1, width + 1, x, yc) for x in xs]
    tools += [cl.box(x - gap / 2, yc, -1, x + gap / 2, yc + R + 1, width + 1) for x in xs]
    tools.append(cl.box(x0 - 1, -5, -1, x1 + 1, 0, width + 1))     # flat mounting face
    if mount != "adhesive":
        tab_x = [x0 + tab / 2] + ([x1 - tab / 2] if mount == "two_tabs" else [])
        for x in tab_x:
            tools.append(cl.cyl_y(hd / 2, -1, base_t + 1, x, width / 2))
            depth = min(hd / 2, base_t - 0.8)
            if depth > 0.2:
                tools.append(cl.bd.Solid.make_cone(hd / 2, hd / 2 + depth + 1, depth + 1,
                                                   cl.bd.Plane((x, base_t - depth, width / 2), (1, 0, 0), (0, 1, 0))))
    body = cl.cut(body, *tools)
    return [cl.on_bed(cl.finish(body, "clip"))]
