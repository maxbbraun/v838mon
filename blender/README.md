# OpenVDB and Blender

These outputs are optional. Run from `build/` after reconstructing the density
and color. For the first command use a Python environment with NumPy and the
`openvdb` bindings. The export was tested with OpenVDB 14.0.

```sh
python ../blender/export.py
```

The exporter reads `work/density/density.npy` and `work/color/colors.npy`,
writes `blender/V838-Mon.vdb` (about 3.2 GB), then reopens each grid to verify
the coordinates and 20,000 sampled values. The density grid is 1800 × 1800 ×
1080 cells. The two log-ratio grids each have 360³ cells. The file stores
half-precision values and omits density at or below 0.0003. One scene unit
is one light-year. The star is at the origin with +X west, +Y north and +Z
toward Earth.

Use Blender 5.3.x to create the Cycles scene.

```sh
blender --background --factory-startup --python-exit-code 1 --python ../blender/scene.py
```

Keep `blender/V838 Monocerotis.blend` beside the VDB. The script reopens the
scene and verifies the relative link and all three grids. Append
`-- --preview` to also render `blender/preview.png` at 620 pixels.

The Cycles shader evaluates inverse-square illumination and single scattering
toward the camera, with separate angular responses for the three filters.
The scene uses fixed white balance, a compact source marker, local contrast
and AgX. The web viewer has its own display palette and tone mapping.
