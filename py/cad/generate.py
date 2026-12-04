"""SplitSTL parametric part generator (build123d / OpenCascade, CPU only).

Usage (run with the venv interpreter E:\\SplitSTL\\venv-cad\\Scripts\\python.exe):

  python generate.py --schema
      Prints the JSON schema of every generator (params with type, min, max, step,
      default, unit, English label) and exits.

  python generate.py --kind enclosure --params "{\\"inner_width\\": 90}" --out <dir> --formats stl,step,3mf
  python generate.py --kind enclosure --params @params.json --out <dir>
  python generate.py --kind enclosure --params - --out <dir>          (params JSON on stdin)

Options: --formats (default stl) any of stl, step, 3mf; --timeout seconds (default 60,
5..300); --name base file name (default = kind, sanitised to [A-Za-z0-9_-]{1,40}).
From Node, prefer `--params -` and write the JSON to stdin (no Windows quoting issues).

Schema notes: param types are number, integer, boolean, enum (options [{value, label}])
and list (item = list of params, max_items). `visible_if` {"other_key": value or [values]}
tells the UI when a param matters; hidden params are still accepted and clamped.
Files: <out>/<name>.stl (binary, all bodies), .step (one solid per body, labelled),
.3mf (one object per body; print-in-place assemblies are one object made of parts).

The last stdout line is always one JSON object:
  {"ok": true, "kind": ..., "files": {"stl": "<abs path>", ...}, "bbox": [x, y, z],
   "volume_mm3": v, "seconds": s, "params": {effective params}, "bodies": [...],
   "triangles": n, "notes": [...], "adjusted": [...], "ignored": [...]}
  {"ok": false, "error": "<code>", "detail": "..."}            (exit code 1)

Error codes: bad_args, unknown_kind, bad_params, bad_formats, bad_out, timeout,
geometry_failed, invalid_geometry, mesh_failed, export_failed, worker_crashed.

The CLI process only validates and clamps the input, then runs the CAD work in a child
process that it kills when the time limit is reached (OpenCascade calls cannot be
interrupted from Python).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from generators import MODULES, schema  # noqa: E402  (pure Python, no CAD import)
from params import clamp_params  # noqa: E402

FORMATS = ("stl", "step", "3mf")
MAX_PARAMS_BYTES = 20000
WORKER_MEMORY_MB = 4096  # per generation (Windows job object limit)
EXT = {"stl": ".stl", "step": ".step", "3mf": ".3mf"}


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def fail(code: str, detail: str = "", **extra) -> None:
    emit({"ok": False, "error": code, "detail": detail[:500], **extra})
    sys.exit(1)


def read_params(arg: str | None) -> dict:
    if arg is None or arg == "":
        return {}
    if arg == "-":
        text = sys.stdin.read(MAX_PARAMS_BYTES + 1)
    elif arg.startswith("@"):
        try:
            with open(arg[1:], "r", encoding="utf-8") as f:
                text = f.read(MAX_PARAMS_BYTES + 1)
        except OSError as e:
            fail("bad_params", f"cannot read params file: {e}")
    else:
        text = arg
    if len(text) > MAX_PARAMS_BYTES:
        fail("bad_params", "params too large")
    try:
        raw = json.loads(text)
    except ValueError as e:
        fail("bad_params", f"invalid JSON: {e}")
    if not isinstance(raw, dict):
        fail("bad_params", "params must be a JSON object")
    return raw


def parse_formats(text: str) -> list[str]:
    fmts = []
    for f in (text or "stl").lower().replace(" ", "").split(","):
        if not f:
            continue
        if f == "stp":
            f = "step"
        if f not in FORMATS:
            fail("bad_formats", f"unknown format {f[:20]!r}; use stl, step, 3mf")
        if f not in fmts:
            fmts.append(f)
    if not fmts:
        fail("bad_formats", "no format")
    return fmts


def main() -> None:
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--schema", action="store_true")
    ap.add_argument("--kind")
    ap.add_argument("--params")
    ap.add_argument("--out")
    ap.add_argument("--formats", default="stl")
    ap.add_argument("--timeout", type=float, default=60.0)
    ap.add_argument("--name")
    ap.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    try:
        args = ap.parse_args()
    except SystemExit as e:
        if e.code == 0:
            raise
        fail("bad_args", "invalid command line")

    if args.worker:
        from worker import run_worker
        run_worker()
        return

    if args.schema:
        sys.stdout.write(json.dumps(schema(), indent=1) + "\n")
        return

    t0 = time.time()
    kind = (args.kind or "").strip().lower()
    if kind not in MODULES:
        fail("unknown_kind", f"kind must be one of {', '.join(MODULES)}")
    raw = read_params(args.params)
    params, adjusted, ignored = clamp_params(MODULES[kind].SPEC["params"], raw)
    formats = parse_formats(args.formats)
    if not args.out:
        fail("bad_out", "--out is required")
    out_dir = os.path.abspath(args.out)
    try:
        os.makedirs(out_dir, exist_ok=True)
    except OSError as e:
        fail("bad_out", str(e))
    name = re.sub(r"[^A-Za-z0-9_-]", "_", args.name or kind)[:40] or kind
    timeout = min(max(args.timeout, 5.0), 300.0)

    job = {"kind": kind, "params": params, "formats": formats, "out": out_dir, "name": name}
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1")
    cmd = [sys.executable, os.path.join(HERE, "generate.py"), "--worker"]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, encoding="utf-8", env=env, cwd=HERE,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    job_handle = _contain(proc)  # noqa: F841  (kept open: closing it kills the worker)
    try:
        stdout, stderr = proc.communicate(json.dumps(job), timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.communicate()
        _cleanup(out_dir, name)
        fail("timeout", f"generation took longer than {timeout:.0f} s", kind=kind)
    proc = subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)
    if proc.stderr:
        sys.stderr.write(proc.stderr[-4000:])
    result = None
    for line in reversed(proc.stdout.strip().splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                result = json.loads(line)
                break
            except ValueError:
                continue
    if not isinstance(result, dict) or "ok" not in result:
        _cleanup(out_dir, name)
        fail("worker_crashed", f"exit code {proc.returncode}", kind=kind)
    if not result.get("ok"):
        _cleanup(out_dir, name)
        result.setdefault("kind", kind)
        emit(result)
        sys.exit(1)
    result["seconds"] = round(time.time() - t0, 2)
    result["adjusted"] = adjusted
    result["ignored"] = ignored
    emit(result)


def _contain(proc):
    """Windows: puts the worker in a job object that kills it when this process dies (even if
    the caller kills us without killing the tree) and caps its memory. Best effort."""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ulonglong) for n in ("r", "w", "o", "rb", "wb", "ob")]

        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class EXTENDED(ctypes.Structure):
            _fields_ = [("Basic", BASIC), ("Io", IO_COUNTERS), ("ProcessMemoryLimit", ctypes.c_size_t),
                        ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                        ("PeakJobMemoryUsed", ctypes.c_size_t)]

        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.OpenProcess.restype = wintypes.HANDLE
        job = k32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = EXTENDED()
        JOB_OBJECT_LIMIT_PROCESS_MEMORY = 0x100
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
        info.Basic.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PROCESS_MEMORY
        info.ProcessMemoryLimit = WORKER_MEMORY_MB * 1024 * 1024
        k32.SetInformationJobObject(wintypes.HANDLE(job), 9, ctypes.byref(info), ctypes.sizeof(info))
        hproc = k32.OpenProcess(0x0100 | 0x0001, False, proc.pid)  # SET_QUOTA | TERMINATE
        if hproc:
            k32.AssignProcessToJobObject(wintypes.HANDLE(job), wintypes.HANDLE(hproc))
            k32.CloseHandle(wintypes.HANDLE(hproc))
        return job
    except Exception:
        return None


def _cleanup(out_dir: str, name: str) -> None:
    for ext in EXT.values():
        for p in (os.path.join(out_dir, name + ext), os.path.join(out_dir, name + ext + ".part")):
            try:
                os.remove(p)
            except OSError:
                pass


if __name__ == "__main__":
    main()
