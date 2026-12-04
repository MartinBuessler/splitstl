"""Registry of parametric generators. Importing this package does not import build123d."""
from __future__ import annotations

from . import bracket, cable_clip, enclosure, hinge, knob, standoff, thread

MODULES = {m.SPEC["kind"]: m for m in (enclosure, hinge, thread, knob, standoff, bracket, cable_clip)}

SCHEMA_VERSION = 1


def schema() -> dict:
    return {
        "version": SCHEMA_VERSION,
        "units": "mm",
        "formats": ["stl", "step", "3mf"],
        "generators": [
            {
                "kind": m.SPEC["kind"],
                "label": m.SPEC["label"],
                "description": m.SPEC["description"],
                "bodies": m.SPEC["bodies"],
                "params": m.SPEC["params"],
            }
            for m in MODULES.values()
        ],
    }
