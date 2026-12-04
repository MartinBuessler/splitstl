"""Shared CAD helpers for the generators (build123d / OpenCascade).

Conventions: millimetres, Z up, every body is returned resting on the bed (z min = 0)
in its print orientation. Helpers return `build123d.Solid` objects.
"""
from __future__ import annotations

import math
import warnings

import build123d as bd
from OCP.BOPAlgo import BOPAlgo_GlueFull
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.collections import List_TopoDS_Shape

warnings.filterwarnings("ignore")  # build123d "unable to clean" chatter goes to stderr otherwise

GAP = 10.0  # distance between bodies laid out side by side


class GeometryError(RuntimeError):
    pass


# --------------------------------------------------------------------------- primitives

def box(x0: float, y0: float, z0: float, x1: float, y1: float, z1: float) -> bd.Solid:
    return bd.Solid.make_box(x1 - x0, y1 - y0, z1 - z0, bd.Plane((x0, y0, z0)))


def cyl_z(r: float, z0: float, z1: float, x: float = 0, y: float = 0) -> bd.Solid:
    return bd.Solid.make_cylinder(r, z1 - z0, bd.Plane((x, y, z0), (1, 0, 0), (0, 0, 1)))


def cyl_x(r: float, x0: float, x1: float, y: float = 0, z: float = 0) -> bd.Solid:
    return bd.Solid.make_cylinder(r, x1 - x0, bd.Plane((x0, y, z), (0, 1, 0), (1, 0, 0)))


def cyl_y(r: float, y0: float, y1: float, x: float = 0, z: float = 0) -> bd.Solid:
    return bd.Solid.make_cylinder(r, y1 - y0, bd.Plane((x, y0, z), (1, 0, 0), (0, 1, 0)))


def cone_z(r0: float, r1: float, z0: float, z1: float, x: float = 0, y: float = 0) -> bd.Solid:
    """Cone with radius r0 at z0 and r1 at z1 (z1 > z0)."""
    return bd.Solid.make_cone(r0, r1, z1 - z0, bd.Plane((x, y, z0), (1, 0, 0), (0, 0, 1)))


def revolve_rz(points: list[tuple[float, float]]) -> bd.Solid:
    """Solid of revolution around Z from a closed (r, z) polygon (r >= 0)."""
    wire = bd.Wire.make_polygon([(r, 0, z) for r, z in points], close=True)
    return bd.Solid.revolve(bd.Face(wire), 360, bd.Axis.Z)


def poly_face(points: list[tuple[float, float]], z: float = 0) -> bd.Face:
    return bd.Face(bd.Wire.make_polygon([(x, y, z) for x, y in points], close=True))


def rrect_face(w: float, h: float, r: float, cx: float = 0, cy: float = 0, z: float = 0) -> bd.Face:
    """Rounded rectangle face in the XY plane at height z (r <= 0.01 gives sharp corners)."""
    r = min(r, w / 2 - 0.01, h / 2 - 0.01)
    if r <= 0.01:
        f = bd.Face.make_rect(w, h)
    else:
        f = bd.RectangleRounded(w, h, r).face()
    return f.moved(bd.Location((cx, cy, z)))


def hex_face(s: float, cx: float = 0, cy: float = 0, z: float = 0) -> bd.Face:
    """Hexagon with flats parallel to X (across flats s along Y, corners on the X axis)."""
    return bd.RegularPolygon(s / 2, 6, major_radius=False).face().moved(bd.Location((cx, cy, z)))


def circle_face(r: float, cx: float = 0, cy: float = 0, z: float = 0) -> bd.Face:
    return bd.Face(bd.Wire.make_circle(r, bd.Plane((cx, cy, z))))


def slot_face(length: float, width: float, cx: float = 0, cy: float = 0, angle: float = 0) -> bd.Face:
    """Stadium (rounded slot) of overall length along X before rotation by `angle` degrees."""
    length = max(length, width + 0.02)
    f = bd.SlotOverall(length, width).face()
    return f.moved(bd.Location((cx, cy, 0), (0, 0, 1), angle))


def prism(face: bd.Face, z0: float, z1: float) -> bd.Solid:
    """Extrudes a face lying in the XY plane (at z = 0) between z0 and z1."""
    return bd.Solid.extrude(face.moved(bd.Location((0, 0, z0))), (0, 0, z1 - z0))


# --------------------------------------------------------------------------- booleans

def solids_of(shape) -> list[bd.Solid]:
    if shape is None:
        return []
    if isinstance(shape, bd.Solid):
        return [shape]
    return list(shape.solids())


def one(shape, what: str = "body") -> bd.Solid:
    s = solids_of(shape)
    if len(s) != 1:
        raise GeometryError(f"{what}: expected one solid, got {len(s)}")
    return s[0]


def _bop(op, args: list, tools: list, glue=None):
    la = List_TopoDS_Shape()
    for x in args:
        la.Append(x.wrapped)
    lt = List_TopoDS_Shape()
    for x in tools:
        lt.Append(x.wrapped)
    op.SetArguments(la)
    op.SetTools(lt)
    op.SetRunParallel(True)
    if glue is not None:
        op.SetGlue(glue)
    op.Build()
    if not op.IsDone():
        raise GeometryError(f"{type(op).__name__} failed")
    res = bd.Shape.cast(op.Shape())
    sol = solids_of(res)
    if len(sol) == 1:
        return sol[0]
    return bd.Compound(sol) if sol else None


def union(base, *others, glue: bool = False):
    others = [o for o in others if o is not None]
    if not others:
        return base
    return _bop(BRepAlgoAPI_Fuse(), [base], others, BOPAlgo_GlueFull if glue else None)


def cut(base, *tools):
    tools = [t for t in tools if t is not None]
    if not tools:
        return base
    return _bop(BRepAlgoAPI_Cut(), [base], tools)


def inter(a, b):
    return _bop(BRepAlgoAPI_Common(), [a], [b])


def finish(shape, name: str) -> bd.Solid:
    """Single valid solid, cleaned, labelled."""
    s = one(shape, name)
    try:
        c = s.clean()  # merges coplanar faces left by the booleans (smaller STEP and mesh)
        if isinstance(c, bd.Solid) and c.is_valid:
            c.label = name
            return c
    except Exception:
        pass
    if not s.is_valid:
        s = s.fix()
        if not s.is_valid:
            raise GeometryError(f"{name}: invalid solid")
    s.label = name
    return s


def moved(s: bd.Solid, x: float = 0, y: float = 0, z: float = 0) -> bd.Solid:
    out = s.moved(bd.Location((x, y, z)))
    out.label = s.label
    return out


def bbox(s) -> tuple[float, float, float, float, float, float]:
    b = s.bounding_box()
    return b.min.X, b.min.Y, b.min.Z, b.max.X, b.max.Y, b.max.Z


def on_bed(s: bd.Solid) -> bd.Solid:
    return moved(s, z=-bbox(s)[2])


# --------------------------------------------------------------------------- holes

def countersink_z(d_hole: float, d_head: float, z_top: float, x: float, y: float, z_bottom: float,
                  up: bool = True) -> bd.Solid:
    """Through hole along Z with a 90 degree countersink opening at z_top (up=True) or at
    z_bottom (up=False). Returns the tool to subtract."""
    depth = (d_head - d_hole) / 2
    hole = cyl_z(d_hole / 2, z_bottom - 1, z_top + 1, x, y)
    if up:
        sink = cone_z(d_hole / 2, d_head / 2 + 1, z_top - depth, z_top + 1, x, y)
    else:
        sink = cone_z(d_head / 2 + 1, d_hole / 2, z_bottom - 1, z_bottom + depth, x, y)
    return hole.fuse(sink)


# --------------------------------------------------------------------------- ISO metric data
# d, coarse pitch, fine pitch, hex across flats s (ISO 4017/4032), hex head height k (ISO 4017),
# nut height m (ISO 4032), socket head dk (ISO 4762), socket key s (ISO 4762),
# pilot hole for screwing into plastic, clearance hole (ISO 273 medium),
# heat-set insert hole diameter and depth (typical knurled brass inserts).
_ISO = {
    "M2":   (2.0, 0.40, 0.25, 4.0, 1.4, 1.6, 3.8, 1.5, 1.7, 2.4, 3.2, 4.0),
    "M2.5": (2.5, 0.45, 0.35, 5.0, 1.7, 2.0, 4.5, 2.0, 2.1, 2.9, 3.6, 5.0),
    "M3":   (3.0, 0.50, 0.35, 5.5, 2.0, 2.4, 5.5, 2.5, 2.5, 3.4, 4.0, 5.7),
    "M4":   (4.0, 0.70, 0.50, 7.0, 2.8, 3.2, 7.0, 3.0, 3.3, 4.5, 5.6, 8.1),
    "M5":   (5.0, 0.80, 0.50, 8.0, 3.5, 4.7, 8.5, 4.0, 4.2, 5.5, 6.4, 9.5),
    "M6":   (6.0, 1.00, 0.75, 10.0, 4.0, 5.2, 10.0, 5.0, 5.0, 6.6, 8.0, 12.7),
    "M8":   (8.0, 1.25, 1.00, 13.0, 5.3, 6.8, 13.0, 6.0, 6.8, 9.0, 9.7, 12.7),
    "M10":  (10.0, 1.50, 1.25, 16.0, 6.4, 8.4, 16.0, 8.0, 8.5, 11.0, 0, 0),
    "M12":  (12.0, 1.75, 1.50, 18.0, 7.5, 10.8, 18.0, 10.0, 10.2, 13.5, 0, 0),
    "M14":  (14.0, 2.00, 1.50, 21.0, 8.8, 12.8, 21.0, 12.0, 12.0, 15.5, 0, 0),
    "M16":  (16.0, 2.00, 1.50, 24.0, 10.0, 14.8, 24.0, 14.0, 14.0, 17.5, 0, 0),
    "M18":  (18.0, 2.50, 1.50, 27.0, 11.5, 15.8, 27.0, 14.0, 15.5, 20.0, 0, 0),
    "M20":  (20.0, 2.50, 1.50, 30.0, 12.5, 18.0, 30.0, 17.0, 17.5, 22.0, 0, 0),
    "M22":  (22.0, 2.50, 1.50, 34.0, 14.0, 19.4, 33.0, 17.0, 19.5, 24.0, 0, 0),
    "M24":  (24.0, 3.00, 2.00, 36.0, 15.0, 21.5, 36.0, 19.0, 21.0, 26.0, 0, 0),
    "M27":  (27.0, 3.00, 2.00, 41.0, 17.0, 23.8, 40.0, 19.0, 24.0, 30.0, 0, 0),
    "M30":  (30.0, 3.50, 2.00, 46.0, 18.7, 25.6, 45.0, 22.0, 26.5, 33.0, 0, 0),
}
ISO_SIZES = list(_ISO.keys())


def iso(size: str) -> dict:
    d, pc, pf, s, k, m, dk, sk, pilot, clear, ins_d, ins_l = _ISO[size]
    return {"d": d, "pitch_coarse": pc, "pitch_fine": pf, "s": s, "k": k, "m": m, "dk": dk,
            "socket": sk, "pilot": pilot, "clearance": clear, "insert_d": ins_d, "insert_depth": ins_l}


def hex_corners(s: float) -> float:
    return s / math.cos(math.radians(30))


def thread_minor_radius(d: float, pitch: float) -> float:
    h = (pitch / 2) / math.tan(math.radians(30))
    return (d - 2 * (5 / 8) * h) / 2


def _iso_profile(d: float, pitch: float, clearance: float, external: bool) -> tuple[float, float, float, float]:
    """(root_radius, apex_radius, root_width, apex_width) of the ISO 68-1 basic profile,
    shifted radially by the printing clearance."""
    minor = thread_minor_radius(d, pitch)
    if external:
        return minor - clearance, d / 2 - clearance, 3 * pitch / 4, pitch / 8
    return d / 2 + clearance, minor + clearance, 7 * pitch / 8, pitch / 4


def _thread_loops(d: float, pitch: float, z_from: float, z_to: float, clearance: float,
                  external: bool, hand: str, interference: float = 0.2) -> list[bd.Solid]:
    """Helical thread turns covering at least [z_from, z_to] (they overshoot both ends by
    up to one pitch: trim or bury the ends). One turn is lofted, the others are copies.
    The turn construction (profile lofted through 11 planes along a helix) follows
    bd_warehouse.thread by Roger Maitland (Apache-2.0); the copies are glued instead of
    fused one by one, which is several times faster for long threads."""
    root_r, apex_r, root_w, apex_w = _iso_profile(d, pitch, clearance, external)
    height = apex_r - root_r
    overlap = -interference * math.copysign(1, height)
    pts = [(root_w / 2, overlap), (root_w / 2, 0), (apex_w / 2, height), (-apex_w / 2, height),
           (-root_w / 2, 0), (-root_w / 2, overlap)]
    if hand == "left":  # the section plane's radial axis flips with the helix direction
        pts = [(x, -y) for x, y in pts]
    helix = bd.Helix(pitch=pitch, height=pitch, radius=root_r, lefthand=hand == "left")
    wires = []
    for i in range(11):
        u = i / 10
        tan = helix % u
        zdir = bd.Vector(tan.X, tan.Y, 0).normalized()
        pl = bd.Plane(helix @ u, x_dir=(0, 0, 1), z_dir=zdir)
        wires.append(bd.Wire.make_polygon([pl.from_local_coords((x, y)) for x, y in pts], close=True))
    turn = bd.Solid.make_loft(wires)
    # fewest whole turns whose profile covers [z_from, z_to] at every angle: overshoot at each
    # end is at most one pitch plus half the root width
    z0 = z_from - root_w / 2 - 0.01 * pitch
    n = max(1, int(math.ceil((z_to + root_w / 2 - z0) / pitch - 1e-9)))
    return [turn.moved(bd.Location((0, 0, z0 + k * pitch))) for k in range(n)]


def _section_fill(shape, z: float, r_tool: float, x: float = 0, y: float = 0) -> float:
    """Material area of `shape` inside the circle r_tool around (x, y) at height z."""
    h = 0.02
    slab = cyl_z(r_tool, z - h / 2, z + h / 2, x, y)
    res = inter(shape, slab)
    return sum(s.volume for s in solids_of(res)) / h


def _check_external(shaft, d: float, pitch: float, clearance: float, core_r: float, z: float) -> None:
    apex = d / 2 - clearance
    area = _section_fill(shaft, z, d / 2 + 1)
    f = (area - math.pi * core_r ** 2) / (math.pi * (apex ** 2 - core_r ** 2))
    if not 0.25 < f < 0.75:
        raise GeometryError(f"external thread check failed (tooth fill {f:.2f})")


def _check_internal(body, d: float, pitch: float, clearance: float, z: float, x: float, y: float) -> None:
    root_r, apex_r, _rw, _aw = _iso_profile(d, pitch, clearance, False)
    bore = root_r - 0.03
    rt = root_r + 0.3
    area = _section_fill(body, z, rt, x, y)
    f = (area - math.pi * (rt ** 2 - bore ** 2)) / (math.pi * (bore ** 2 - apex_r ** 2))
    if not 0.3 < f < 0.85:
        raise GeometryError(f"internal thread check failed (tooth fill {f:.2f})")


def _glue_turns(turns: list[bd.Solid]):
    """Fuses consecutive turns that touch face to face (fast glue mode, checked)."""
    g = union(turns[0], *turns[1:], glue=True)
    if len(solids_of(g)) != 1 or not g.is_valid:
        g = union(turns[0], *turns[1:])
    return g


def _end_tool(r_out: float, z_face: float, r_cone: float | None, outward: int, reach: float) -> bd.Solid:
    """Revolved tool removing everything beyond the face plane z_face (outward = -1 below,
    +1 above) and, when r_cone is given, outside a 45 degree cone that starts at radius r_cone
    on the face (external thread chamfer)."""
    zf, zo = z_face, z_face + outward * reach
    if r_cone is None:
        pts = [(0, zf), (r_out, zf), (r_out, zo), (0, zo)]
    else:
        zc = zf - outward * (r_out - r_cone)
        pts = [(0, zf), (r_cone, zf), (r_out, zc), (r_out, zo), (0, zo)]
    return revolve_rz(pts)


def external_thread(d: float, pitch: float, length: float, clearance: float, hand: str = "right",
                    ends: tuple[str, str] = ("raw", "chamfer")) -> bd.Solid:
    """Threaded shaft from z=0 to z=length (ISO 68-1 basic profile). `clearance` moves the
    profile radially inward (printing allowance). Each end is 'raw' (thread overshoots by up to
    one pitch: bury it in another body), 'square' or 'chamfer' (45 degree lead-in)."""
    root_r = _iso_profile(d, pitch, clearance, True)[0]
    core_r = root_r + 0.03
    turns = _thread_loops(d, pitch, 0, length, clearance, True, hand)
    core = cyl_z(core_r, 0 if ends[0] == "raw" else -0.5, length if ends[1] == "raw" else length + 0.5)
    shaft = union(core, *solids_of(_glue_turns(turns)))
    r_out = d / 2 + 1
    r_cone = max(core_r - 0.3 * pitch, 0.5 * core_r)
    tools = []
    for end, zf, outward in ((ends[0], 0.0, -1), (ends[1], length, 1)):
        if end == "raw":
            continue
        tools.append(_end_tool(r_out, zf, r_cone if end == "chamfer" else None, outward, 2 * pitch + 2))
    shaft = one(cut(shaft, *tools), "thread")
    # self-check in the full-profile zone (between the chamfers)
    lead = (d / 2 - clearance) - r_cone + 0.05 * pitch
    lo = lead if ends[0] == "chamfer" else 0.0
    hi = length - (lead if ends[1] == "chamfer" else 0.0)
    if hi - lo >= 0.05 * pitch:
        _check_external(shaft, d, pitch, clearance, core_r, (lo + hi) / 2)
    return shaft


def add_internal_thread(body: bd.Solid, d: float, pitch: float, z0: float, z1: float, clearance: float,
                        hand: str = "right", x: float = 0, y: float = 0, open_bottom: bool = True,
                        open_top: bool = True) -> bd.Solid:
    """Bores a threaded hole along Z between z0 and z1 at (x, y) into `body`. Open ends get a
    45 degree entry countersink; a closed end is a blind bottom (the body must be solid there)."""
    root_r, apex_r, _rw, _aw = _iso_profile(d, pitch, clearance, False)
    bore = cyl_z(root_r - 0.03, z0 - 1 if open_bottom else z0, z1 + 1 if open_top else z1)
    turns = _thread_loops(d, pitch, z0, z1, clearance, False, hand)
    th = solids_of(_glue_turns(turns))
    body = cut(body.moved(bd.Location((-x, -y, 0))), bore)
    body = union(body, *th)
    r_face = root_r + 0.25
    depth = r_face - apex_r + 0.05
    r_out = r_face + 1
    tools = []
    if open_bottom:
        tools.append(revolve_rz([(0, z0 - 2 * pitch - 2), (r_out, z0 - 2 * pitch - 2), (r_out, z0 - 1),
                                 (r_face - depth, z0 + depth), (0, z0 + depth)]))
    if open_top:
        tools.append(revolve_rz([(0, z1 + 2 * pitch + 2), (r_out, z1 + 2 * pitch + 2), (r_out, z1 + 1),
                                 (r_face - depth, z1 - depth), (0, z1 - depth)]))
    body = one(cut(body, *tools), "threaded body")
    _check_internal(body, d, pitch, clearance, (z0 + z1) / 2, 0, 0)
    return body.moved(bd.Location((x, y, 0)))


def nut_chamfer_body(s: float, h: float, both: bool = True) -> bd.Solid:
    """Revolved body that trims hex corners with the usual 30 degree chamfer."""
    e = hex_corners(s)
    r0 = 0.95 * s / 2
    r1 = e / 2 + 0.5
    hc = (r1 - r0) * math.tan(math.radians(30))
    hc = min(hc, h / 2 - 0.01)
    pts = [(0, 0), (r0, 0), (r1, hc)]
    if both:
        pts += [(r1, h - hc), (r0, h)]
    else:
        pts += [(r1, h + 1)]
        pts += [(0, h + 1)]
        return revolve_rz(pts)
    pts += [(0, h)]
    return revolve_rz(pts)


# --------------------------------------------------------------------------- wall tools

def wall_tool(face_uv: bd.Face, axis: str, coord: float, depth: float) -> bd.Solid:
    """Extrudes a 2D face drawn in XY with x = position along a wall and y = height (Z)
    into a cutting tool. axis 'x': wall normal to X, the face sits in the plane x = coord and
    is extruded by `depth` along +X (u maps to Y). axis 'y': plane y = coord, extruded along
    +Y (u maps to X)."""
    if axis == "x":
        f = (bd.Plane.YZ * face_uv).moved(bd.Location((coord, 0, 0)))
        return bd.Solid.extrude(f, (depth, 0, 0))
    f = (bd.Plane.XZ * face_uv).moved(bd.Location((0, coord, 0)))
    return bd.Solid.extrude(f, (0, depth, 0))


def chamfer_edges_z(solid: bd.Solid, length: float, top: bool = True, bottom: bool = True) -> bd.Solid:
    faces = solid.faces().sort_by(bd.Axis.Z)
    edges = []
    if bottom:
        edges += list(faces[0].edges())
    if top:
        edges += list(faces[-1].edges())
    return one(solid.chamfer(length, None, edges), "chamfer")
