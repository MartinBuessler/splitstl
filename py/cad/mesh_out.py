"""Tessellation and mesh writers (binary STL, 3MF) for build123d shapes.

One triangulation per body is shared by the STL and the 3MF, vertices are merged,
and every body is checked closed and outward-oriented before anything is written.
"""
from __future__ import annotations

import io
import zipfile
from xml.sax.saxutils import escape

import numpy as np


class MeshError(RuntimeError):
    pass


def tessellate(shape, linear: float, angular: float) -> tuple[np.ndarray, np.ndarray]:
    """Triangulates a build123d Shape. Returns merged (vertices float64 (n,3), triangles int (m,3))."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.TopAbs import TopAbs_REVERSED
    from OCP.TopLoc import TopLoc_Location

    BRepMesh_IncrementalMesh(shape.wrapped, linear, False, angular, True)
    verts: list[np.ndarray] = []
    tris: list[np.ndarray] = []
    offset = 0
    for face in shape.faces():
        loc = TopLoc_Location()
        poly = BRep_Tool.Triangulation_s(face.wrapped, loc)
        if poly is None:
            raise MeshError("face without triangulation")
        trsf = loc.Transformation()
        n = poly.NbNodes()
        pts = np.empty((n, 3))
        for i in range(1, n + 1):
            p = poly.Node(i).Transformed(trsf)
            pts[i - 1] = (p.X(), p.Y(), p.Z())
        m = poly.NbTriangles()
        t = np.empty((m, 3), dtype=np.int64)
        for i in range(1, m + 1):
            a, b, c = poly.Triangle(i).Get()
            t[i - 1] = (a, b, c)
        t -= 1
        if face.wrapped.Orientation() == TopAbs_REVERSED:
            t = t[:, [0, 2, 1]]
        verts.append(pts)
        tris.append(t + offset)
        offset += n
    if not verts:
        raise MeshError("empty shape")
    v = np.concatenate(verts)
    t = np.concatenate(tris)
    return _merge(v, t, 1e5)


def _merge(v: np.ndarray, t: np.ndarray, scale: float) -> tuple[np.ndarray, np.ndarray]:
    key = np.round(v * scale).astype(np.int64)
    uniq, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inverse = inverse.reshape(-1)
    t2 = inverse[t]
    keep = (t2[:, 0] != t2[:, 1]) & (t2[:, 1] != t2[:, 2]) & (t2[:, 0] != t2[:, 2])
    return v[first], t2[keep]


def check_closed(v: np.ndarray, t: np.ndarray) -> tuple[bool, float]:
    """Closed 2-manifold with consistent orientation? Returns (ok, signed volume)."""
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    # every directed edge exactly once, and its reverse exists exactly once
    directed = e[:, 0].astype(np.int64) * (len(v) + 1) + e[:, 1]
    reverse = e[:, 1].astype(np.int64) * (len(v) + 1) + e[:, 0]
    d_sorted = np.sort(directed)
    if len(d_sorted) > 1 and np.any(d_sorted[1:] == d_sorted[:-1]):
        return False, 0.0
    ok = bool(np.all(np.isin(reverse, directed)))
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    vol = float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0)
    return ok, vol


def mesh_body(shape, linear: float, angular: float) -> tuple[np.ndarray, np.ndarray, float]:
    v, t = tessellate(shape, linear, angular)
    ok, vol = check_closed(v, t)
    if not ok:  # rare rounding split of a shared node: retry with a coarser merge grid
        v2, t2 = _merge(v, t, 1e4)
        ok, vol = check_closed(v2, t2)
        if ok:
            v, t = v2, t2
    if not ok:
        raise MeshError("mesh not closed")
    if vol <= 0:
        raise MeshError("mesh inside out")
    return v, t, vol


def write_stl(path: str, meshes: list[tuple[str, np.ndarray, np.ndarray]],
              header: bytes = b"SplitSTL parametric part (build123d)") -> int:
    count = sum(len(t) for _, _, t in meshes)
    dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
    data = np.zeros(count, dtype=dt)
    i = 0
    for _, v, t in meshes:
        tri = v[t]
        n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        ln = np.linalg.norm(n, axis=1, keepdims=True)
        ln[ln == 0] = 1
        data["n"][i:i + len(t)] = n / ln
        data["v"][i:i + len(t)] = tri
        i += len(t)
    with open(path, "wb") as f:
        f.write(header[:80].ljust(80, b" "))
        f.write(np.uint32(count).tobytes())
        f.write(data.tobytes())
    return count


_CT = ('<?xml version="1.0" encoding="UTF-8"?>\n'
       '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
       '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
       '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
       '</Types>')
_RELS = ('<?xml version="1.0" encoding="UTF-8"?>\n'
         '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
         '<Relationship Target="/3D/3dmodel.model" Id="rel0" '
         'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')


def write_3mf(path: str, meshes: list[tuple[str, np.ndarray, np.ndarray]], title: str,
              group: str | None = None) -> None:
    """One 3MF object per body, or (group set) one object made of all bodies as parts, which
    slicers keep together (print-in-place assemblies)."""
    out = io.StringIO()
    out.write('<?xml version="1.0" encoding="UTF-8"?>\n'
              '<model unit="millimeter" xml:lang="en-US" '
              'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">')
    out.write(f'<metadata name="Title">{escape(title)}</metadata>'
              '<metadata name="Application">SplitSTL</metadata><resources>')
    for idx, (name, v, t) in enumerate(meshes, start=1):
        out.write(f'<object id="{idx}" type="model" name="{escape(name)}"><mesh><vertices>')
        out.write("".join(f'<vertex x="{x:.5f}" y="{y:.5f}" z="{z:.5f}"/>' for x, y, z in v.tolist()))
        out.write("</vertices><triangles>")
        out.write("".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in t.tolist()))
        out.write("</triangles></mesh></object>")
    if group:
        gid = len(meshes) + 1
        out.write(f'<object id="{gid}" type="model" name="{escape(group)}"><components>')
        out.write("".join(f'<component objectid="{i}"/>' for i in range(1, len(meshes) + 1)))
        out.write("</components></object></resources><build>")
        out.write(f'<item objectid="{gid}"/>')
    else:
        out.write("</resources><build>")
        out.write("".join(f'<item objectid="{i}"/>' for i in range(1, len(meshes) + 1)))
    out.write("</build></model>")
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.writestr("[Content_Types].xml", _CT)
        z.writestr("_rels/.rels", _RELS)
        z.writestr("3D/3dmodel.model", out.getvalue())
