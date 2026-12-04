"""Parameter specs and clamping for the parametric generators.

Pure Python (no CAD import) so `generate.py --schema` and input validation stay fast.
Every value coming from the outside goes through `clamp_params`: unknown keys are
dropped, numbers are parsed, snapped to their step and clamped to [min, max], enums
fall back to their default, lists are truncated to `max_items`.
"""
from __future__ import annotations

import math
from typing import Any


def num(key: str, label: str, lo: float, hi: float, default: float, step: float = 0.1,
        unit: str = "mm", help: str | None = None, visible_if: dict | None = None) -> dict:
    return _clean({"key": key, "type": "number", "min": lo, "max": hi, "step": step,
                   "default": default, "unit": unit, "label": label, "help": help,
                   "visible_if": visible_if})


def integer(key: str, label: str, lo: int, hi: int, default: int, step: int = 1, unit: str = "",
            help: str | None = None, visible_if: dict | None = None) -> dict:
    return _clean({"key": key, "type": "integer", "min": lo, "max": hi, "step": step,
                   "default": default, "unit": unit, "label": label, "help": help,
                   "visible_if": visible_if})


def boolean(key: str, label: str, default: bool, help: str | None = None,
            visible_if: dict | None = None) -> dict:
    return _clean({"key": key, "type": "boolean", "default": default, "label": label,
                   "help": help, "visible_if": visible_if})


def enum(key: str, label: str, options: list[tuple[str, str]], default: str,
         help: str | None = None, visible_if: dict | None = None) -> dict:
    return _clean({"key": key, "type": "enum",
                   "options": [{"value": v, "label": l} for v, l in options],
                   "default": default, "label": label, "help": help, "visible_if": visible_if})


def items(key: str, label: str, item: list[dict], max_items: int, default: list,
          help: str | None = None, visible_if: dict | None = None) -> dict:
    return _clean({"key": key, "type": "list", "item": item, "max_items": max_items,
                   "default": default, "label": label, "help": help, "visible_if": visible_if})


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v is not None}


_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off", ""}


def _to_float(raw: Any) -> float | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        v = float(raw)
    elif isinstance(raw, str) and len(raw) <= 32:
        try:
            v = float(raw.strip().replace(",", "."))
        except ValueError:
            return None
    else:
        return None
    return v if math.isfinite(v) else None


def coerce(spec: dict, raw: Any) -> tuple[Any, bool]:
    """Returns (value, adjusted). `adjusted` is True when the input was changed."""
    t = spec["type"]
    if t in ("number", "integer"):
        v = _to_float(raw)
        if v is None:
            return spec["default"], True
        step = spec.get("step") or 0
        out = v
        out = min(max(out, spec["min"]), spec["max"])
        if step:  # snap to the step grid anchored at min (half-up, so odd-only integers stay odd)
            out = spec["min"] + math.floor((out - spec["min"]) / step + 0.5) * step
            if out > spec["max"] + 1e-9:
                out -= step
        if t == "integer":
            out = int(round(out))
        else:
            out = round(out, 6)
        return out, abs(out - v) > 1e-9
    if t == "boolean":
        if isinstance(raw, bool):
            return raw, False
        if isinstance(raw, (int, float)) and raw in (0, 1):
            return bool(raw), False
        if isinstance(raw, str) and raw.strip().lower() in _TRUE | _FALSE:
            return raw.strip().lower() in _TRUE, False
        return spec["default"], True
    if t == "enum":
        values = [o["value"] for o in spec["options"]]
        if isinstance(raw, str):
            if raw in values:
                return raw, False
            low = {v.lower(): v for v in values}
            if raw.strip().lower() in low:
                return low[raw.strip().lower()], False
        return spec["default"], True
    if t == "list":
        if not isinstance(raw, list):
            return [dict(x) for x in spec["default"]], True
        out, adjusted = [], len(raw) > spec["max_items"]
        for entry in raw[: spec["max_items"]]:
            if not isinstance(entry, dict):
                adjusted = True
                continue
            vals, adj, _ign = clamp_params(spec["item"], entry)
            adjusted = adjusted or bool(adj)
            out.append(vals)
        return out, adjusted
    raise ValueError(f"unknown param type {t}")


def clamp_params(specs: list[dict], raw: dict) -> tuple[dict, list[str], list[str]]:
    """Returns (params, adjusted_keys, ignored_keys). Missing keys get their default."""
    known = {s["key"] for s in specs}
    params: dict[str, Any] = {}
    adjusted: list[str] = []
    for s in specs:
        if s["key"] in raw:
            v, adj = coerce(s, raw[s["key"]])
            if adj:
                adjusted.append(s["key"])
        else:
            v = s["default"]
            if s["type"] == "list":
                v = [dict(x) for x in v]
        params[s["key"]] = v
    ignored = sorted(str(k)[:40] for k in raw.keys() if k not in known)
    return params, adjusted, ignored


def defaults(specs: list[dict]) -> dict:
    return clamp_params(specs, {})[0]


def extremes(specs: list[dict], which: str) -> dict:
    """All numeric params at their min ('min') or max ('max'); other params at default."""
    out = {}
    for s in specs:
        if s["type"] in ("number", "integer"):
            out[s["key"]] = s[which]
    return out
