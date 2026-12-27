# Rendering in Blender

The Blender scripts turn the reconstructed dust into an OpenVDB volume and an editable Cycles scene. They run independently of the browser viewer.

## Export the volume

Run the [reconstruction](../README.md#reconstruct-from-the-observations) through the density and color stages. The exporter reads two arrays under `build/`.

| Input | Contents |
| --- | --- |
| `work/density/density.npy` | Relative dust density on a 1,800 × 1,800 × 1,080 Cartesian grid |
| `work/color/colors.npy` | Two local filter corrections on a 360³ grid |

The web release `model.zip` contains a lower-resolution emissivity volume. Blender needs the full density array from the reconstruction.

Run both commands below from `build/`. Use a Python environment with NumPy and the `openvdb` Python bindings for the export. The exporter was tested with OpenVDB 14.0.

```sh
python ../blender/export.py
```

The exporter writes `blender/V838-Mon.vdb` (about 3.2 GB) and reopens it to check the coordinate transforms, active voxel counts and 20,000 sample values per grid. It stores half-precision values and omits density at or below 0.0003 in the model’s relative units.

One scene unit equals one light-year. The star is at the origin. Positive $x$ points west, positive $y$ north and positive $z$ toward Earth. The grids `log606` and `log435` store the natural logarithms of the [color corrections](../reconstruction/color/) relative to F814W.

## Create the scene

Use Blender 5.3.x to build and verify the scene.

```sh
blender --background --factory-startup --python-exit-code 1 --python ../blender/scene.py
```

Keep `blender/V838 Monocerotis.blend` beside `V838-Mon.vdb`. The script reopens the scene and checks the relative file link and all three grids. Append `-- --preview` to the command to render a 620 × 620 preview at `blender/preview.png`. The saved scene renders at 2,400 × 2,400 pixels.

The four orthographic cameras show the cloud from Earth, at a shallow tilt, at an oblique angle and from the side. The shader models inverse-square illumination and single scattering toward the camera with a separate angular response for each filter. The star marks the source position. Its size and brightness are illustrative.

Blender uses fixed white balance, local contrast and the AgX view transform. These choices differ from the [browser palette and tone mapping](../reconstruction/palette/). To bypass local contrast, set the highlighted multiplier in the compositor to zero.
