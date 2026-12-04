"""Multicolour 3MF for AMS / MMU printers: a few filament colours from per-face colours, painted per triangle.

The 3MF carries the painting the way the slicers store it themselves: `paint_color` (Bambu Studio, OrcaSlicer) and
`slic3rpe:mmu_segmentation` (PrusaSlicer) on each triangle, plus base materials so plain 3MF viewers show the colours.
Only numpy is needed, so the GPU worker and the test stub share it.
"""
from __future__ import annotations

import io
import zipfile

import numpy as np


# ---------------------------------------------------------------- colours
def _srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], axis=1)


def quantize(face_rgb: np.ndarray, areas: np.ndarray, k: int, adjacency: np.ndarray | None = None, seed: int = 7):
    """k filament colours (area-weighted k-means in Lab), then a majority filter so no speckles are left.

    Returns (labels per face, palette as uint8 RGB), palette sorted by painted area, largest first.
    """
    rng = np.random.default_rng(seed)
    lab = _srgb_to_lab(face_rgb)
    w = np.maximum(areas, 1e-12)
    p = w / w.sum()
    sample = rng.choice(len(lab), size=min(len(lab), 60_000), replace=False, p=p) if len(lab) > 60_000 else np.arange(len(lab))
    pts = lab[sample]
    k = max(1, min(k, len(np.unique(face_rgb, axis=0))))
    # k-means++ start.
    centers = [pts[rng.integers(len(pts))]]
    for _ in range(1, k):
        d = np.min(((pts[:, None, :] - np.array(centers)[None]) ** 2).sum(-1), axis=1)
        centers.append(pts[rng.choice(len(pts), p=d / d.sum())] if d.sum() > 0 else pts[rng.integers(len(pts))])
    centers = np.array(centers)
    for _ in range(30):
        lbl = np.argmin(((pts[:, None, :] - centers[None]) ** 2).sum(-1), axis=1)
        new = np.array([pts[lbl == j].mean(0) if np.any(lbl == j) else centers[j] for j in range(k)])
        if np.allclose(new, centers, atol=0.05):
            break
        centers = new
    labels = np.empty(len(lab), dtype=np.int32)
    for s in range(0, len(lab), 200_000):
        labels[s:s + 200_000] = np.argmin(((lab[s:s + 200_000, None, :] - centers[None]) ** 2).sum(-1), axis=1)
    if adjacency is not None and len(adjacency):
        labels = _majority(labels, adjacency, k)
    # Palette colour = area-weighted mean RGB of its faces; order by area.
    palette, order = [], []
    for j in range(k):
        sel = labels == j
        a = w[sel].sum()
        rgb = (face_rgb[sel].astype(np.float64) * w[sel, None]).sum(0) / a if a > 0 else np.array([128, 128, 128])
        palette.append(np.clip(np.round(rgb), 0, 255).astype(np.uint8))
        order.append(-a)
    rank = np.argsort(order)
    remap = np.empty(k, dtype=np.int32)
    remap[rank] = np.arange(k)
    return remap[labels], np.array(palette)[rank]


def _majority(labels: np.ndarray, adjacency: np.ndarray, k: int, rounds: int = 3) -> np.ndarray:
    """Each face takes the colour most of its neighbours have (three passes)."""
    a, b = adjacency[:, 0], adjacency[:, 1]
    for _ in range(rounds):
        votes = np.zeros((len(labels), k), dtype=np.int32)
        np.add.at(votes, (a, labels[b]), 1)
        np.add.at(votes, (b, labels[a]), 1)
        best = votes.argmax(1)
        strong = votes[np.arange(len(labels)), best] >= 2
        labels = np.where(strong & (votes[np.arange(len(labels)), labels] < 2), best, labels)
    return labels


# ---------------------------------------------------------------- 3MF
def paint_code(extruder: int) -> str:
    """Triangle painting code used by PrusaSlicer / Bambu Studio / OrcaSlicer for a whole triangle (1-based extruder)."""
    if extruder < 3:
        return "%X" % (extruder << 2)
    return "%XC" % (extruder - 3)


def write_painted_3mf(vertices: np.ndarray, faces: np.ndarray, labels: np.ndarray, palette: np.ndarray, title: str) -> bytes:
    """One object, every triangle painted with filament (label + 1)."""
    hexes = ["#%02X%02X%02X" % tuple(int(v) for v in c) for c in palette]
    out = io.StringIO()
    out.write('<?xml version="1.0" encoding="UTF-8"?>\n')
    out.write('<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"'
              ' xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n')
    out.write(f' <metadata name="Title">{_esc(title)}</metadata>\n <metadata name="Application">SplitSTL</metadata>\n')
    out.write(f' <metadata name="Description">{_esc("AMS colours: " + ", ".join(f"{i + 1} {h}" for i, h in enumerate(hexes)))}</metadata>\n')
    out.write(' <resources>\n  <basematerials id="1">\n')
    for i, h in enumerate(hexes):
        out.write(f'   <base name="Filament {i + 1}" displaycolor="{h}FF"/>\n')
    out.write('  </basematerials>\n  <object id="2" type="model" pid="1" pindex="0">\n   <mesh>\n    <vertices>\n')
    out.write("".join(f'     <vertex x="{x:.4f}" y="{y:.4f}" z="{z:.4f}"/>\n' for x, y, z in vertices))
    out.write('    </vertices>\n    <triangles>\n')
    codes = [paint_code(i + 1) for i in range(len(palette))]
    out.write("".join(
        f'     <triangle v1="{a}" v2="{b}" v3="{c}" pid="1" p1="{l}" paint_color="{codes[l]}" slic3rpe:mmu_segmentation="{codes[l]}"/>\n'
        for (a, b, c), l in zip(faces.tolist(), labels.tolist())))
    out.write('    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build>\n  <item objectid="2"/>\n </build>\n</model>\n')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr("3D/3dmodel.model", out.getvalue())
    return buf.getvalue()


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
