"""Child process of generate.py: builds the part, checks it and writes the files.

Reads one JSON job on stdin ({kind, params, formats, out, name}) and prints one JSON
result line on stdout. Never call it directly; generate.py enforces the time limit.
"""
from __future__ import annotations

import json
import math
import os
import sys
import time
import traceback
import warnings

warnings.filterwarnings("ignore")


class Ctx:
    def __init__(self, params: dict):
        self.params = params
        self.notes: list[str] = []
        self.single_object: str | None = None  # 3MF: keep all bodies as parts of one object

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)


def _emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def _round(v: float, n: int = 3) -> float:
    return float(round(v, n))


def run_worker() -> None:
    t0 = time.time()
    try:
        job = json.loads(sys.stdin.read())
        from generators import MODULES
        from params import clamp_params

        mod = MODULES[job["kind"]]
        params, _adj, _ign = clamp_params(mod.SPEC["params"], job["params"])
        formats = list(job["formats"])
        out_dir = job["out"]
        name = job["name"]
    except Exception as e:  # malformed job: only reachable when called by hand
        _emit({"ok": False, "error": "bad_args", "detail": str(e)[:300]})
        sys.exit(1)

    try:
        import cadlib  # noqa: F401  (imports build123d, ~2 s)
        t_import = time.time() - t0
        ctx = Ctx(params)
        bodies = mod.build(params, ctx)
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        _emit({"ok": False, "error": "geometry_failed", "detail": f"{type(e).__name__}: {e}"[:300],
               "kind": job["kind"]})
        sys.exit(1)
    t_build = time.time() - t0

    import build123d as bd
    import mesh_out

    vols = []
    try:
        for b in bodies:
            if not isinstance(b, bd.Solid) or not b.is_valid:
                raise ValueError(f"body {getattr(b, 'label', '?')} is not a valid solid")
            vols.append(b.volume)
            if vols[-1] <= 0:
                raise ValueError(f"body {b.label} has no volume")
    except Exception as e:
        _emit({"ok": False, "error": "invalid_geometry", "detail": str(e)[:300], "kind": job["kind"]})
        sys.exit(1)

    # one compound for bbox / STEP
    allc = bd.Compound(children=list(bodies)) if len(bodies) > 1 else bodies[0]
    bb = allc.bounding_box()
    size = [bb.size.X, bb.size.Y, bb.size.Z]
    volume = sum(vols)

    meshes = []
    body_info = []
    try:
        for b, bvol in zip(bodies, vols):
            bbb = b.bounding_box()
            diag = math.sqrt(bbb.size.X ** 2 + bbb.size.Y ** 2 + bbb.size.Z ** 2)
            lin = min(0.05, max(0.01, diag * 1e-4))
            v, t, mvol = mesh_out.mesh_body(b, lin, 0.2)
            meshes.append((b.label or "body", v, t))
            body_info.append({"name": b.label or "body",
                              "bbox": [_round(bbb.size.X, 2), _round(bbb.size.Y, 2), _round(bbb.size.Z, 2)],
                              "volume_mm3": _round(bvol, 1), "triangles": int(len(t))})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        _emit({"ok": False, "error": "mesh_failed", "detail": str(e)[:300], "kind": job["kind"]})
        sys.exit(1)
    t_mesh = time.time() - t0 - t_build

    files = {}
    try:
        for fmt in formats:
            path = os.path.join(out_dir, name + {"stl": ".stl", "step": ".step", "3mf": ".3mf"}[fmt])
            tmp = path + ".part"
            if fmt == "stl":
                mesh_out.write_stl(tmp, meshes)
            elif fmt == "3mf":
                mesh_out.write_3mf(tmp, meshes, f"SplitSTL {job['kind']}", ctx.single_object)
            else:
                if not bd.export_step(allc, tmp):
                    raise RuntimeError("STEP writer failed")
            os.replace(tmp, path)
            files[fmt] = path
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        _emit({"ok": False, "error": "export_failed", "detail": str(e)[:300], "kind": job["kind"]})
        sys.exit(1)

    _emit({
        "ok": True,
        "kind": job["kind"],
        "files": files,
        "bbox": [_round(s, 2) for s in size],
        "volume_mm3": _round(volume, 1),
        "seconds": _round(time.time() - t0, 2),
        "timing": {"import": _round(t_import, 2), "build": _round(t_build - t_import, 2),
                   "mesh": _round(t_mesh, 2)},
        "triangles": int(sum(len(t) for _, _, t in meshes)),
        "bodies": body_info,
        "params": ctx.params,
        "notes": ctx.notes,
        "single_object": bool(ctx.single_object),
    })
