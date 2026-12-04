"""Mesh <-> STEP conversion with OpenCascade (OCP), CPU only.

Usage (run with the venv interpreter E:\\SplitSTL\\venv-cad\\Scripts\\python.exe):

  python step.py --to-step --in model.stl --out <dir> [--max-triangles 100000] [--name model]
      STL (binary or ASCII), OBJ or 3MF -> <out>/model.step (AP214). Vertices are welded, the triangles
      are joined along their shared edges into shells (BRepBuilderAPI_Sewing closes small cracks in
      small open meshes), closed shells become solids (cavities become voids), coplanar faces are
      merged (ShapeUpgrade_UnifySameDomain) so CAD-like meshes give clean planar faces. Curved
      surfaces stay faceted. A STEP above 20 MB is zipped instead (<out>/model.step.zip, ~4x smaller).

  python step.py --from-step --in part.step --out <dir> [--deflection 0.1] [--formats stl,3mf]
                 [--max-triangles 4000000]
      STEP/STP -> <out>/model.stl (binary, every body) and model.3mf (one object per body).
      --deflection is the largest distance between the true surface and the triangles (mm,
      0.01..0.5); if the mesh would exceed --max-triangles it is coarsened (note "deflection_raised").

stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line (the runTool contract of server/tasks.ts):
  {"ok": true, "mode": "to_step", "files": {"step": "model.step"} or {"zip": "model.step.zip"}, "triangles": n, "faces": n,
   "faces_before_merge": n, "solids": n, "open_shells": n, "watertight": bool, "volume_mm3": v|null,
   "bbox": [x, y, z], "step_bytes": n, "seconds": s, "notes": [...]}
  {"ok": true, "mode": "from_step", "files": {"stl": "model.stl", "3mf": "model.3mf"}, "bodies": n, "solids": n,
   "faces": n, "triangles": n, "watertight": bool, "volume_mm3": v|null, "bbox": [x, y, z],
   "deflection": d, "seconds": s, "notes": [...]}
  {"ok": false, "error": "<code>", "detail": "..."}                       (exit code 1)

Error codes: bad_args, bad_file, empty_mesh, too_many_triangles, no_shape, mesh_failed,
export_failed, too_large (out of memory).
Notes: welded_tolerance, degenerate_removed, duplicates_removed, normals_fixed, normals_flipped,
sewn, open_mesh, non_manifold, deflection_raised, faces_skipped.
Long OpenCascade calls cannot be interrupted from Python: the caller enforces the time limit by
killing the process (server/tasks.ts runTool). The process caps its own memory (Windows job object).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import zipfile
from types import SimpleNamespace
from xml.etree import ElementTree as ET

import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

MEMORY_MB = int(os.environ.get("STEP_MEMORY_MB", "8192"))
ZIP_ABOVE = 20 * 1024 * 1024
SEW_MAX_TRIANGLES = 30000  # BRepBuilderAPI_Sewing gets slow on large meshes (minutes at 100k)
T0 = time.time()


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def progress(p: float, stage: str) -> None:
    sys.stdout.write(f"PROGRESS {max(0.0, min(1.0, p)):.3f} {stage}\n")
    sys.stdout.flush()


class Fail(Exception):
    def __init__(self, code: str, detail: str = "", **extra):
        super().__init__(code)
        self.code, self.detail, self.extra = code, detail, extra


# ------------------------------------------------------------------------------------------ mesh input

def load_mesh(path: str) -> np.ndarray:
    """Triangles (n, 3, 3) float64 from STL (binary/ASCII), OBJ or 3MF."""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        raise Fail("bad_file", str(e))
    ext = os.path.splitext(path)[1].lower()
    if data[:2] == b"PK" or ext == ".3mf":
        return _load_3mf(data)
    if ext == ".obj":
        return _load_obj(data)
    return _load_stl(data)


def _load_stl(data: bytes) -> np.ndarray:
    if len(data) >= 84:
        n = int(np.frombuffer(data[80:84], "<u4")[0])
        if 84 + 50 * n <= len(data) and (84 + 50 * n == len(data) or not data[:5].lower() == b"solid"):
            dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
            return np.frombuffer(data, dt, count=n, offset=84)["v"].astype(np.float64)
    if data[:5].lower() == b"solid":
        nums = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", data)
        if nums and len(nums) % 3 == 0:
            try:
                return np.array(nums, dtype=np.float64).reshape(-1, 3, 3)
            except ValueError as e:
                raise Fail("bad_file", f"ASCII STL: {e}")
    raise Fail("bad_file", "not an STL file")


def _load_obj(data: bytes) -> np.ndarray:
    verts: list[list[float]] = []
    tris: list[tuple[int, int, int]] = []
    for line in data.decode("utf-8", "replace").splitlines():
        if line.startswith("v "):
            p = line.split()
            if len(p) >= 4:
                verts.append([float(p[1]), float(p[2]), float(p[3])])
        elif line.startswith("f "):
            idx = []
            for tok in line.split()[1:]:
                i = int(tok.split("/")[0])
                idx.append(i - 1 if i > 0 else len(verts) + i)
            for k in range(1, len(idx) - 1):
                tris.append((idx[0], idx[k], idx[k + 1]))
    if not verts or not tris:
        raise Fail("bad_file", "OBJ without faces")
    v = np.asarray(verts, dtype=np.float64)
    t = np.asarray(tris, dtype=np.int64)
    if t.min() < 0 or t.max() >= len(v):
        raise Fail("bad_file", "OBJ face index out of range")
    return v[t]


def _strip(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _transform(text: str | None) -> np.ndarray | None:
    """3MF transform "m00 m01 m02 m10 ... m32" (row vectors: p' = [p 1] @ M) as a 4x3 matrix."""
    if not text:
        return None
    vals = [float(x) for x in text.split()]
    if len(vals) != 12:
        return None
    return np.array(vals).reshape(4, 3)


def _load_3mf(data: bytes) -> np.ndarray:
    import io
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        names = z.namelist()
        model = next((n for n in names if n.lower() == "3d/3dmodel.model"), None) or next((n for n in names if n.lower().endswith(".model")), None)
        if not model:
            raise Fail("bad_file", "3MF without a model")
        root = ET.fromstring(z.read(model))
    except Fail:
        raise
    except Exception as e:
        raise Fail("bad_file", f"3MF: {e}")
    objects: dict[str, dict] = {}
    build: list[tuple[str, np.ndarray | None]] = []
    for el in root.iter():
        tag = _strip(el.tag)
        if tag == "object":
            obj: dict = {"mesh": None, "components": []}
            for child in el:
                ct = _strip(child.tag)
                if ct == "mesh":
                    vs, ts = [], []
                    for part in child:
                        pt = _strip(part.tag)
                        if pt == "vertices":
                            vs = [(float(v.get("x")), float(v.get("y")), float(v.get("z"))) for v in part]
                        elif pt == "triangles":
                            ts = [(int(t.get("v1")), int(t.get("v2")), int(t.get("v3"))) for t in part]
                    if vs and ts:
                        obj["mesh"] = (np.asarray(vs, dtype=np.float64), np.asarray(ts, dtype=np.int64))
                elif ct == "components":
                    obj["components"] = [(c.get("objectid"), _transform(c.get("transform"))) for c in child]
            objects[el.get("id")] = obj
        elif tag == "item":
            build.append((el.get("objectid"), _transform(el.get("transform"))))

    out: list[np.ndarray] = []

    def place(oid: str, m: np.ndarray | None, depth: int) -> None:
        obj = objects.get(oid)
        if obj is None or depth > 16:
            return
        if obj["mesh"] is not None:
            v, t = obj["mesh"]
            if t.min() < 0 or t.max() >= len(v):
                raise Fail("bad_file", "3MF triangle index out of range")
            if m is not None:
                v = v @ m[:3] + m[3]
            out.append(v[t])
        for cid, cm in obj["components"]:
            total = cm
            if m is not None:
                total = m if cm is None else np.vstack([cm[:3] @ m[:3], cm[3] @ m[:3] + m[3]])
            place(cid, total, depth + 1)

    for oid, m in build or [(k, None) for k in objects]:
        place(oid, m, 0)
    if not out:
        raise Fail("bad_file", "3MF without triangles")
    return np.concatenate(out)


# ------------------------------------------------------------------------------------------ mesh analysis

def weld(tri: np.ndarray, notes: list[str]) -> tuple[np.ndarray, np.ndarray]:
    """Shared vertices (exact match, then a small tolerance if that leaves cracks). Returns (V, T)."""
    flat = tri.reshape(-1, 3)
    V, inv = np.unique(flat, axis=0, return_inverse=True)
    T = inv.reshape(-1, 3)
    if _open_edges(T) > 0:
        size = float(np.ptp(flat, axis=0).max()) or 1.0
        q = max(size * 1e-6, 1e-6)
        key = np.round(flat / q).astype(np.int64)
        _, first, inv2 = np.unique(key, axis=0, return_index=True, return_inverse=True)
        T2 = inv2.reshape(-1, 3)
        if _open_edges(T2) < _open_edges(T):
            V, T = flat[first], T2
            notes.append("welded_tolerance")
    return V, T


def _open_edges(T: np.ndarray) -> int:
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1)
    _, c = np.unique(e, axis=0, return_counts=True)
    return int((c == 1).sum())


def clean(V: np.ndarray, T: np.ndarray, notes: list[str]) -> np.ndarray:
    """Drops triangles with repeated corners or no area, and exact duplicates."""
    n0 = len(T)
    keep = (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    area2 = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    size = float(np.ptp(V, axis=0).max()) or 1.0
    keep &= area2 > (size * 1e-9) ** 2
    T = T[keep]
    if len(T) < n0:
        notes.append("degenerate_removed")
    _, first = np.unique(np.sort(T, axis=1), axis=0, return_index=True)
    if len(first) < len(T):
        T = T[np.sort(first)]
        notes.append("duplicates_removed")
    return T


def edges_of(T: np.ndarray):
    """Unique undirected edges, per-triangle edge ids (n, 3) for sides (0,1), (1,2), (2,0), use counts."""
    d = np.stack([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], axis=1)  # (n, 3, 2) directed
    und = np.sort(d.reshape(-1, 2), axis=1)
    ue, inv, counts = np.unique(und, axis=0, return_inverse=True, return_counts=True)
    return ue, inv.reshape(-1, 3), counts, d


def orient(T: np.ndarray, notes: list[str]) -> np.ndarray:
    """Makes the winding consistent across every two-sided edge (breadth-first over the triangles)."""
    ue, eid, counts, d = edges_of(T)
    fwd = d[:, :, 0] == ue[eid][:, :, 0]  # side runs along the edge's stored direction
    two = counts[eid] == 2
    flat_e, flat_t, flat_f = eid[two], np.nonzero(two)[0], fwd[two]
    order = np.argsort(flat_e, kind="stable")
    flat_e, flat_t, flat_f = flat_e[order], flat_t[order], flat_f[order]
    ta, tb = flat_t[0::2], flat_t[1::2]
    same = flat_f[0::2] == flat_f[1::2]  # both use the edge in the same direction: inconsistent
    if not same.any():
        return T
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import breadth_first_order

    n = len(T)
    ones = np.ones(2 * len(ta), dtype=np.int8)
    g = coo_matrix((ones, (np.concatenate([ta, tb]), np.concatenate([tb, ta]))), shape=(n, n)).tocsr()
    bad = set(zip(np.minimum(ta, tb)[same].tolist(), np.maximum(ta, tb)[same].tolist()))
    flip = np.zeros(n, dtype=bool)
    seen = np.zeros(n, dtype=bool)
    for start in range(n):
        if seen[start]:
            continue
        nodes, pred = breadth_first_order(g, start, directed=False, return_predecessors=True)
        seen[nodes] = True
        fl = flip  # local alias
        for node, p in zip(nodes[1:].tolist(), pred[nodes[1:]].tolist()):
            fl[node] = fl[p] ^ ((node, p) in bad if node < p else (p, node) in bad)
    if flip.any():
        T = T.copy()
        T[flip] = T[flip][:, [0, 2, 1]]
        notes.append("normals_fixed")
    return T


def components(T: np.ndarray, eid: np.ndarray, n_edges: int) -> tuple[int, np.ndarray]:
    """Connected parts of the mesh (triangles linked through shared edges)."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    n = len(T)
    rows = np.repeat(np.arange(n), 3)
    cols = n + eid.reshape(-1)
    g = coo_matrix((np.ones(len(rows), dtype=np.int8), (rows, cols)), shape=(n + n_edges, n + n_edges))
    k, labels = connected_components(g, directed=False)
    tl = labels[:n]
    uniq, tl = np.unique(tl, return_inverse=True)
    return len(uniq), tl


def signed_volume(V: np.ndarray, T: np.ndarray) -> float:
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0)


def inside(point: np.ndarray, V: np.ndarray, T: np.ndarray) -> bool:
    """Ray parity test (a slightly tilted ray, to avoid hitting edges exactly)."""
    d = np.array([0.5773, 0.5774, 0.5775])
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    e1, e2 = b - a, c - a
    p = np.cross(d, e2)
    det = np.einsum("ij,ij->i", e1, p)
    ok = np.abs(det) > 1e-12
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    s = point - a
    u = np.einsum("ij,ij->i", s, p) * inv
    q = np.cross(s, e1)
    v = (q @ d) * inv
    t = np.einsum("ij,ij->i", e2, q) * inv
    hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0)
    return bool(hit.sum() % 2)


# ------------------------------------------------------------------------------------------ mesh -> STEP

def to_step(args) -> dict:
    notes: list[str] = []
    progress(0.02, "reading")
    tri = load_mesh(args.inp)
    if len(tri) == 0:
        raise Fail("empty_mesh", "no triangles")
    if len(tri) > args.max_triangles:
        raise Fail("too_many_triangles", f"{len(tri)} triangles, limit {args.max_triangles}", triangles=int(len(tri)))
    if not np.isfinite(tri).all():
        raise Fail("bad_file", "non-finite coordinates")
    progress(0.06, "welding")
    V, T = weld(tri, notes)
    T = clean(V, T, notes)
    if len(T) == 0:
        raise Fail("empty_mesh", "only degenerate triangles")
    T = orient(T, notes)
    ue, eid, counts, d = edges_of(T)
    n_comp, label = components(T, eid, len(ue))
    if (counts > 2).any():
        notes.append("non_manifold")

    # Per part: closed (every edge shared by exactly two triangles, consistent winding) or open.
    parts = []
    for k in range(n_comp):
        idx = np.nonzero(label == k)[0]
        closed = bool((counts[eid[idx]] == 2).all())
        vol = signed_volume(V, T[idx]) if closed else 0.0
        parts.append({"idx": idx, "closed": closed, "vol": vol, "voids": [], "void_of": None})
    # Closed parts wound inwards are either cavities of another part or inside-out parts.
    outers = [p for p in parts if p["closed"] and p["vol"] > 0]
    for p in parts:
        if not p["closed"] or p["vol"] >= 0:
            continue
        pt = V[T[p["idx"][0], 0]]
        host = None
        for o in sorted(outers, key=lambda o: o["vol"]):
            if o["vol"] > -p["vol"] and inside(pt, V, T[o["idx"]]):
                host = o
                break
        if host is not None:
            host["voids"].append(p)
            p["void_of"] = host
        else:
            T[p["idx"]] = T[p["idx"]][:, [0, 2, 1]]
            p["vol"] = -p["vol"]
            if "normals_flipped" not in notes:
                notes.append("normals_flipped")
    if any(not p["closed"] for p in parts):
        notes.append("open_mesh")
    ue, eid, counts, d = edges_of(T)
    fwd = d[:, :, 0] == ue[eid][:, :, 0]

    progress(0.1, "sewing")
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakeVertex
    from OCP.gp import gp_Pnt
    from OCP.TopoDS import TopoDS_Compound, TopoDS_Shell, TopoDS_Solid, TopoDS_Wire

    used = np.unique(ue)
    vmap = {}
    for i in used.tolist():
        x, y, z = V[i].tolist()
        vmap[i] = BRepBuilderAPI_MakeVertex(gp_Pnt(x, y, z)).Vertex()
    edges = [BRepBuilderAPI_MakeEdge(vmap[a], vmap[b]).Edge() for a, b in ue.tolist()]
    B = BRep_Builder()
    total = len(T)
    done = 0
    skipped = 0
    eid_l, fwd_l = eid.tolist(), fwd.tolist()
    step_every = max(2000, total // 40)

    def shell_of(idx: np.ndarray) -> TopoDS_Shell:
        nonlocal done, skipped
        sh = TopoDS_Shell()
        B.MakeShell(sh)
        for k in idx.tolist():
            w = TopoDS_Wire()
            B.MakeWire(w)
            ek, fk = eid_l[k], fwd_l[k]
            for s in range(3):
                ed = edges[ek[s]]
                B.Add(w, ed if fk[s] else ed.Reversed())
            w.Closed(True)
            mf = BRepBuilderAPI_MakeFace(w, True)
            if mf.IsDone():
                B.Add(sh, mf.Face())
            else:
                skipped += 1
            done += 1
            if done % step_every == 0:
                progress(0.1 + 0.5 * done / total, "sewing")
        return sh

    comp = TopoDS_Compound()
    B.MakeCompound(comp)
    n_solids = n_open = 0
    open_shells = []
    for p in parts:
        if p["void_of"] is not None:
            continue
        sh = shell_of(p["idx"])
        if p["closed"]:
            sh.Closed(True)
            so = TopoDS_Solid()
            B.MakeSolid(so)
            B.Add(so, sh)
            for v in p["voids"]:
                vs = shell_of(v["idx"])
                vs.Closed(True)
                B.Add(so, vs)
            B.Add(comp, so)
            n_solids += 1
        else:
            open_shells.append((sh, len(p["idx"])))
    if skipped:
        notes.append("faces_skipped")

    # Open parts: try to close small cracks (sewing is fast enough on small meshes only).
    for sh, n in open_shells:
        if n <= SEW_MAX_TRIANGLES:
            from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing
            from OCP.TopAbs import TopAbs_SHELL
            from OCP.TopExp import TopExp_Explorer
            from OCP.TopoDS import TopoDS

            size = float(np.ptp(V, axis=0).max()) or 1.0
            sew = BRepBuilderAPI_Sewing(max(1e-4, size * 1e-5))
            sew.Add(sh)
            sew.Perform()
            res = sew.SewedShape()
            if sew.NbFreeEdges() == 0 and sew.NbMultipleEdges() == 0:
                ex = TopExp_Explorer(res, TopAbs_SHELL)
                if ex.More():
                    s2 = TopoDS.Shell(ex.Current())
                    so = _solid_from_shell(s2)
                    if so is not None:
                        B.Add(comp, so)
                        n_solids += 1
                        if "sewn" not in notes:
                            notes.append("sewn")
                        continue
            B.Add(comp, res)
        else:
            B.Add(comp, sh)
        n_open += 1
    if n_open == 0 and "open_mesh" in notes:
        notes.remove("open_mesh")

    faces_before = _count(comp, "face")
    progress(0.62, "merging")
    shape = comp
    try:
        from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain

        u = ShapeUpgrade_UnifySameDomain(comp, True, True, False)
        u.SetLinearTolerance(args.merge_tol)
        u.SetAngularTolerance(args.merge_angle)
        u.Build()
        merged = u.Shape()
        if not merged.IsNull():
            shape = merged
    except Exception as e:  # keep the triangle faces rather than fail
        notes.append("merge_failed")
        sys.stderr.write(f"unify failed: {e}\n")
    faces = _count(shape, "face")
    solids = _count(shape, "solid")

    volume = None
    if solids:
        from OCP.BRepGProp import BRepGProp
        from OCP.GProp import GProp_GProps

        g = GProp_GProps()
        BRepGProp.VolumeProperties_s(shape, g)
        volume = round(float(g.Mass()), 2)

    progress(0.8, "writing")
    out = os.path.join(args.out, "model.step")
    _write_step(shape, out + ".part", args.name)
    os.replace(out + ".part", out)
    files = {"step": "model.step"}  # names inside --out (no server paths in the result)
    size = os.path.getsize(out)
    if size > ZIP_ABOVE:
        progress(0.95, "writing")
        zp = os.path.join(args.out, "model.step.zip")
        with zipfile.ZipFile(zp + ".part", "w", compression=zipfile.ZIP_DEFLATED, compresslevel=5) as z:
            z.write(out, f"{args.name}.step")
        os.replace(zp + ".part", zp)
        # Only the zip is kept (a 500k-triangle STEP is ~340 MB, its zip ~80 MB).
        os.remove(out)
        files = {"zip": "model.step.zip"}
    bb = np.ptp(V, axis=0)
    return {
        "ok": True, "mode": "to_step", "files": files, "triangles": int(len(T)), "faces": faces,
        "faces_before_merge": faces_before, "solids": solids, "open_shells": n_open,
        "watertight": n_open == 0 and solids > 0, "volume_mm3": volume,
        "bbox": [round(float(x), 3) for x in bb], "step_bytes": size, "notes": notes,
    }


def _solid_from_shell(sh):
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeSolid
    from OCP.BRepLib import BRepLib

    try:
        ms = BRepBuilderAPI_MakeSolid(sh)
        if not ms.IsDone():
            return None
        so = ms.Solid()
        BRepLib.OrientClosedSolid_s(so)
        return so
    except Exception:
        return None


def _count(shape, what: str) -> int:
    from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer

    n = 0
    ex = TopExp_Explorer(shape, TopAbs_FACE if what == "face" else TopAbs_SOLID)
    while ex.More():
        n += 1
        ex.Next()
    return n


def _write_step(shape, path: str, name: str) -> None:
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.Interface import Interface_Static
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer

    w = STEPControl_Writer()
    # The parameters exist once the STEP controller is set up (first writer created).
    Interface_Static.SetCVal_s("write.step.schema", "AP214IS")
    Interface_Static.SetCVal_s("write.step.unit", "MM")
    Interface_Static.SetIVal_s("write.surfacecurve.mode", 0)  # no 2D p-curves: half the file size
    Interface_Static.SetCVal_s("write.step.product.name", name)
    if w.Transfer(shape, STEPControl_AsIs) != IFSelect_RetDone:
        raise Fail("export_failed", "STEP transfer failed")
    try:
        from OCP.APIHeaderSection import APIHeaderSection_MakeHeader
        from OCP.TCollection import TCollection_HAsciiString

        h = APIHeaderSection_MakeHeader(w.Model())
        h.SetName(TCollection_HAsciiString(name))
        h.SetOriginatingSystem(TCollection_HAsciiString("SplitSTL (splitstl.com)"))
        h.SetPreprocessorVersion(TCollection_HAsciiString("Open CASCADE STEP processor"))
    except Exception:
        pass
    if w.Write(path) != IFSelect_RetDone:
        raise Fail("export_failed", "STEP write failed")


# ------------------------------------------------------------------------------------------ STEP -> mesh

def from_step(args) -> dict:
    notes: list[str] = []
    progress(0.03, "reading")
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.BRepTools import BRepTools
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPControl import STEPControl_Reader
    from OCP.TopAbs import TopAbs_SHELL, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer

    r = STEPControl_Reader()
    if r.ReadFile(args.inp) != IFSelect_RetDone:
        raise Fail("bad_file", "not a readable STEP file")
    progress(0.25, "reading")
    r.TransferRoots()
    shape = r.OneShape()
    if shape is None or shape.IsNull() or _count(shape, "face") == 0:
        raise Fail("no_shape", "the STEP file holds no surfaces")
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box)
    lo, hi = box.CornerMin(), box.CornerMax()
    bbox = [hi.X() - lo.X(), hi.Y() - lo.Y(), hi.Z() - lo.Z()]
    diag = math.sqrt(sum(v * v for v in bbox)) or 1.0
    defl = min(0.5, max(0.01, args.deflection))
    # Huge parts: keep the triangle count sane even at the finest setting.
    defl = max(defl, diag * 2e-6)

    # Bodies: solids, else shells, else the whole shape.
    bodies = []
    for kind in (TopAbs_SOLID, TopAbs_SHELL):
        ex = TopExp_Explorer(shape, kind)
        while ex.More():
            bodies.append(ex.Current())
            ex.Next()
        if bodies:
            break
    n_solids = len(bodies) if _count(shape, "solid") else 0
    if not bodies:
        bodies = [shape]

    for attempt in range(4):
        progress(0.4 + attempt * 0.05, "meshing")
        BRepMesh_IncrementalMesh(shape, defl, False, args.angle, True)
        n = _triangle_count(shape)
        if n <= args.max_triangles:
            break
        if attempt == 3:
            raise Fail("too_many_triangles", f"{n} triangles at {defl:.3f} mm", triangles=n)
        BRepTools.Clean_s(shape)
        defl *= 2.5
        if "deflection_raised" not in notes:
            notes.append("deflection_raised")

    progress(0.65, "exporting")
    import mesh_out

    meshes = []
    closed_all = True
    volume = 0.0
    for i, b in enumerate(bodies):
        v, t = _triangles(b)
        if len(t) == 0:
            continue
        ok, vol = mesh_out.check_closed(v, t)
        if not ok:
            v2, t2 = mesh_out._merge(v, t, 1e4)
            ok2, vol2 = mesh_out.check_closed(v2, t2)
            if ok2:
                v, t, ok, vol = v2, t2, ok2, vol2
        closed_all &= ok
        volume += abs(vol) if ok else 0.0
        meshes.append((f"body {i + 1}" if len(bodies) > 1 else args.name, v, t))
    if not meshes:
        raise Fail("mesh_failed", "no triangles")
    files = {}
    try:
        if "stl" in args.formats:
            p = os.path.join(args.out, "model.stl")
            mesh_out.write_stl(p + ".part", meshes, header=b"SplitSTL STEP to STL (Open CASCADE)")
            os.replace(p + ".part", p)
            files["stl"] = "model.stl"
        if "3mf" in args.formats:
            progress(0.85, "exporting")
            p = os.path.join(args.out, "model.3mf")
            mesh_out.write_3mf(p + ".part", meshes, args.name)
            os.replace(p + ".part", p)
            files["3mf"] = "model.3mf"
    except Fail:
        raise
    except Exception as e:
        raise Fail("export_failed", str(e))
    return {
        "ok": True, "mode": "from_step", "files": files, "bodies": len(meshes), "solids": n_solids,
        "faces": _count(shape, "face"), "triangles": int(sum(len(t) for _, _, t in meshes)),
        "watertight": bool(closed_all), "volume_mm3": round(volume, 2) if closed_all else None,
        "bbox": [round(v, 3) for v in bbox], "deflection": round(defl, 4), "notes": notes,
    }


def _triangle_count(shape) -> int:
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_FACE
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS

    n = 0
    ex = TopExp_Explorer(shape, TopAbs_FACE)
    while ex.More():
        poly = BRep_Tool.Triangulation_s(TopoDS.Face(ex.Current()), TopLoc_Location())
        if poly is not None:
            n += poly.NbTriangles()
        ex.Next()
    return n


def _triangles(shape) -> tuple[np.ndarray, np.ndarray]:
    """Merged vertices and triangles of every meshed face of `shape` (orientation respected)."""
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS

    verts, tris = [], []
    offset = 0
    ex = TopExp_Explorer(shape, TopAbs_FACE)
    while ex.More():
        face = TopoDS.Face(ex.Current())
        ex.Next()
        loc = TopLoc_Location()
        poly = BRep_Tool.Triangulation_s(face, loc)
        if poly is None:
            continue
        trsf = loc.Transformation()
        n = poly.NbNodes()
        pts = np.empty((n, 3))
        for i in range(1, n + 1):
            p = poly.Node(i).Transformed(trsf)
            pts[i - 1] = (p.X(), p.Y(), p.Z())
        m = poly.NbTriangles()
        t = np.empty((m, 3), dtype=np.int64)
        for i in range(1, m + 1):
            t[i - 1] = poly.Triangle(i).Get()
        t -= 1
        if face.Orientation() == TopAbs_REVERSED:
            t = t[:, [0, 2, 1]]
        verts.append(pts)
        tris.append(t + offset)
        offset += n
    if not verts:
        return np.zeros((0, 3)), np.zeros((0, 3), dtype=np.int64)
    import mesh_out

    return mesh_out._merge(np.concatenate(verts), np.concatenate(tris), 1e5)


# ------------------------------------------------------------------------------------------ main

def _limit_memory() -> None:
    """Windows: caps this process's memory (a job object), so a huge file fails instead of
    starving the PC. Best effort."""
    try:
        from generate import _contain, WORKER_MEMORY_MB  # noqa: F401
        import generate

        generate.WORKER_MEMORY_MB = MEMORY_MB
        _limit_memory.job = _contain(SimpleNamespace(pid=os.getpid()))  # kept open for the process life
    except Exception:
        pass


def main() -> int:
    ap = argparse.ArgumentParser(description="Mesh <-> STEP conversion (OpenCascade)")
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--to-step", action="store_true")
    mode.add_argument("--from-step", action="store_true")
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--name", default="model")
    ap.add_argument("--max-triangles", type=int, default=0)
    ap.add_argument("--deflection", type=float, default=0.05)
    ap.add_argument("--angle", type=float, default=0.3)
    ap.add_argument("--formats", default="stl,3mf")
    ap.add_argument("--merge-tol", type=float, default=1e-4, help="mm: planes closer than this merge")
    ap.add_argument("--merge-angle", type=float, default=1e-4, help="radians")
    try:
        args = ap.parse_args()
    except SystemExit as e:
        if e.code == 0:
            raise
        emit({"ok": False, "error": "bad_args", "detail": "invalid command line"})
        return 1
    args.name = re.sub(r"[^A-Za-z0-9_-]", "_", args.name)[:40] or "model"
    args.formats = [f for f in args.formats.lower().split(",") if f in ("stl", "3mf")] or ["stl"]
    if not args.max_triangles:
        args.max_triangles = 100_000 if args.to_step else 4_000_000
    try:
        if not os.path.isfile(args.inp):
            raise Fail("bad_args", "input file not found")
        os.makedirs(args.out, exist_ok=True)
        _limit_memory()
        res = to_step(args) if args.to_step else from_step(args)
    except Fail as f:
        emit({"ok": False, "error": f.code, "detail": f.detail[:500], **f.extra})
        return 1
    except MemoryError:
        emit({"ok": False, "error": "too_large", "detail": "out of memory"})
        return 1
    except Exception as e:  # OpenCascade exceptions included
        import traceback

        traceback.print_exc(file=sys.stderr)
        msg = f"{type(e).__name__}: {e}"
        code = "too_large" if "OutOfMemory" in msg or "bad_alloc" in msg else ("export_failed" if args.to_step else "mesh_failed")
        emit({"ok": False, "error": code, "detail": msg[:500]})
        return 1
    res["seconds"] = round(time.time() - T0, 2)
    progress(1, "done")
    emit(res)
    return 0


if __name__ == "__main__":
    sys.exit(main())
