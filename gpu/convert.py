#!/usr/bin/env python3
"""Converts OBJ / GLB / glTF / 3MF / PLY / OFF files to a single binary STL (all bodies merged).

Usage: python convert.py input output.stl [--y-up]
  --y-up  rotates +90 degrees about X so a Y-up model (glTF, most game assets) stands on Z.
"""
import argparse
import json

import numpy as np
import trimesh


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--y-up", action="store_true")
    args = ap.parse_args()
    mesh = trimesh.load(args.input, force="mesh", process=False)
    if args.y_up:
        mesh.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
    mesh.export(args.output, file_type="stl")
    print(json.dumps({"triangles": int(len(mesh.faces)), "extents": [round(float(x), 4) for x in mesh.extents]}))


if __name__ == "__main__":
    main()
