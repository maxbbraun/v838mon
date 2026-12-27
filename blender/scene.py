"""Create and verify the Cycles scene in Blender 5.3."""

from pathlib import Path
import math
import sys

import bpy
from mathutils import Vector

directory = Path("blender").resolve()
vfile = directory / "V838-Mon.vdb"
blend = directory / "V838 Monocerotis.blend"
if not vfile.is_file():
    raise FileNotFoundError(f"Run export.py from build/ first. Missing {vfile}")

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = 'V838 Monocerotis · Steady illumination'
scene.render.engine = 'CYCLES'
scene.cycles.samples = 240
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 0
if hasattr(scene.cycles, 'volume_step_rate'):
    scene.cycles.volume_step_rate = 0.65
if hasattr(scene.cycles, 'volume_max_steps'):
    scene.cycles.volume_max_steps = 4096
scene.render.resolution_x = scene.render.resolution_y = 2400
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_depth = '16'
scene.render.filepath = '//render.png'
scene.world = bpy.data.worlds.new('Black sky')
scene.world.color = (0, 0, 0)
for n in scene.world.node_tree.nodes:
    if n.type == 'BACKGROUND':
        n.inputs[1].default_value = 0.0
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - High Contrast'
scene['Scale'] = '1 Blender unit = 1 light-year. +Z toward Earth, +Y north, +X west.'

# All three grids share a world-space origin, even though their resolutions differ.
bpy.ops.object.volume_import(filepath=str(vfile))
obj = bpy.context.object
obj.name = 'Echo tomography | relative dust density'
obj.data.name = 'V838 Mon · OpenVDB'
obj.data.grids.load()
assert obj.data.grids.is_loaded and 'density' in [g.name for g in obj.data.grids]
bpy.context.view_layer.update()
print('Loaded', [(g.name, g.data_type) for g in obj.data.grids], obj.dimensions[:], obj.location[:], flush=True)
obj.data.display.density = 0.35

# In the optically thin limit, emission along each ray represents light scattered toward the camera.
mat = bpy.data.materials.new('Steady point source · single scattering')
mat.use_nodes = True
obj.data.materials.clear()
obj.data.materials.append(mat)
nt = mat.node_tree
nt.nodes.clear()


def node(typ, name, x, y):
    n = nt.nodes.new('ShaderNode' + typ)
    n.name = n.label = name
    n.location = (x, y)
    n.width = 166
    return n


def put(n, slot, v):
    if isinstance(v, (float, int)):
        n.inputs[slot].default_value = v
    else:
        nt.links.new(v, n.inputs[slot])


def mathnode(op, name, a, b, x, y):
    n = node('Math', name, x, y)
    n.operation = op
    put(n, 0, a)
    put(n, 1, b)
    return n.outputs[0]


def vec(op, name, a, b, x, y):
    n = node('VectorMath', name, x, y)
    n.operation = op
    put(n, 0, a)
    if b is not None:
        put(n, 1, b)
    return n.outputs['Vector' if op == 'NORMALIZE' else 'Value']


# F814W sets the reference emissivity. The radial direction points from the
# star to the dust, and Incoming points from the dust toward the camera.
# Their dot product is the scattering cosine. The reference asymmetry is g = 0.56.
geo = node('NewGeometry', 'At scattering point', -1150, 80)
p = geo.outputs['Position']
inc = geo.outputs['Incoming']
radial = vec('NORMALIZE', 'Radial direction', p, None, -930, -140)
cost = vec('DOT_PRODUCT', 'Scattering cosine', radial, inc, -715, -140)
mu = mathnode('MULTIPLY', '2g cos θ', cost, 1.12, -510, -140)
den = mathnode('SUBTRACT', '1 + g² − 2g cos θ', 1.3136, mu, -300, -140)
phase = mathnode('POWER', 'Angular response', den, -1.5, -90, -140)
rad = vec('LENGTH', 'Radius in light-years', p, None, -930, 300)
r2 = mathnode('MULTIPLY', 'Squared distance', rad, rad, -705, 300)
fac = mathnode('DIVIDE', 'Incident flux × (1 − g²)', 0.6864, r2, -485, 300)
info = node('VolumeInfo', 'Inferred dust density', -490, 540)
flux = mathnode('MULTIPLY', 'Illuminated dust', info.outputs['Density'], fac, -260, 380)
j = mathnode('MULTIPLY', 'Into viewing direction', flux, phase, 155, 115)


def ratio(field, band, g, gain, y):
    """Reweight F814W by the relative phase function and fitted band field."""
    att = node('Attribute', 'Local log ratio ' + band, -350, y - 265)
    att.attribute_type = 'GEOMETRY'
    att.attribute_name = field
    local = mathnode('POWER', 'Relative color ' + band, math.e, att.outputs['Fac'], -100, y - 265)
    dot = mathnode('MULTIPLY', '2g cos θ ' + band, cost, 2 * g, -350, y)
    denom = mathnode('SUBTRACT', 'Denominator ' + band, 1.0 + g * g, dot, -100, y)
    rel = mathnode('DIVIDE', 'Phase ratio base ' + band, den, denom, 155, y)
    angular = mathnode('POWER', 'Angular response ' + band, rel, 1.5, 370, y)
    scale = mathnode('MULTIPLY', 'Source and balance ' + band, local, gain * (1.0 - g * g) / 0.6864, 370, y - 265)
    return mathnode('MULTIPLY', 'Ratio to F814W ' + band, angular, scale, 600, y - 30)


# Multiply the filter weights from reconstruction/color/pack.py by the
# Blender white balance, with F814W fixed at unity.
green = ratio('log606', 'F606W', 0.6, 0.9175063 * 1.035, -535)
blue = ratio('log435', 'F435W', 0.64, 0.27016687 * 3.38, -1170)
bands = node('CombineXYZ', 'F814W · F606W · F435W', 825, -485)
put(bands, 0, 1.0)
put(bands, 1, green)
put(bands, 2, blue)
em = node('Emission', 'Scattered radiance', 1085, 125)
put(em, 'Color', bands.outputs[0])
put(em, 'Strength', j)
output = node('OutputMaterial', 'Volume only', 1340, 125)
put(output, 'Volume', em.outputs[0])

# The oversized star marks the source position and uses the integrated outburst color.
bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=0.036, location=(0, 0, 0))
star = bpy.context.object
star.name = 'V838 Mon | position marker (oversized)'
st = bpy.data.materials.new('Time-integrated source marker')
st.use_nodes = True
bs = st.node_tree.nodes.get('Principled BSDF')
bs.inputs['Emission Color'].default_value = (1, 0.50472436, 0.40231185, 1)
bs.inputs['Emission Strength'].default_value = 12
star.data.materials.append(st)


def camera(name, yaw, pitch, span):
    """Place an orthographic camera using angles in degrees and a span in light-years."""
    d = bpy.data.cameras.new(name)
    cam = bpy.data.objects.new(name, d)
    scene.collection.objects.link(cam)
    a, b = (math.radians(yaw), math.radians(pitch))
    v = Vector((math.sin(a) * math.cos(b), math.sin(b), math.cos(a) * math.cos(b)))
    cam.location = v * 30 + Vector((0, 0, 1.5))
    cam.rotation_euler = (-b, a, 0)
    d.type = 'ORTHO'
    d.ortho_scale = span
    d.clip_start = 0.03
    d.clip_end = 80
    return cam


scene.camera = camera('01 · Earth | north up', 0, 0, 17.5)
camera('02 · Shallow tilt', 6, 2, 17.5)
camera('03 · Oblique', 35, 12, 18)
camera('04 · Side | Earth at left', 90, 0, 22)
for o in scene.objects:
    o.select_set(False)
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            sp = area.spaces.active
            sp.region_3d.view_perspective = 'CAMERA'
            sp.region_3d.view_camera_zoom = 10
            sp.overlay.show_overlays = False
            sp.clip_end = 1000
            sp.shading.background_type = 'WORLD'

# Compare log luminance to three blurred images, then limit the contrast
# adjustment and apply the same exposure multiplier to all channels.
comp = bpy.data.node_groups.new('V838 Mon · Local contrast', 'CompositorNodeTree')
scene.compositing_node_group = comp
comp.interface.new_socket(name='Image', in_out='OUTPUT', socket_type='NodeSocketColor')


def cn(kind, title, x, y):
    n = comp.nodes.new(kind)
    n.name = n.label = title
    n.location = (x, y)
    n.width = 175
    return n


def plug(n, i, val):
    if isinstance(val, (int, float)):
        n.inputs[i].default_value = val
    else:
        comp.links.new(val, n.inputs[i])


def calc(op, name, a, b, x, y):
    n = cn('ShaderNodeMath', name, x, y)
    n.operation = op
    plug(n, 0, a)
    if b is not None:
        plug(n, 1, b)
    return n.outputs[0]


base = cn('CompositorNodeRLayers', 'Scattered light', -1370, 510).outputs['Image']
Y = cn('CompositorNodeRGBToBW', 'Luminance', -1145, 100)
plug(Y, 0, base)
dark = calc('ADD', 'Shadow floor', Y.outputs[0], 0.028, -930, 100)
logY = calc('LOGARITHM', 'Log brightness', dark, math.e, -715, 100)
gains = []
for i, (name, size, fac) in enumerate([('Fine', 7, 1.27), ('Medium', 29, 0.98), ('Broad', 113, 0.84)]):
    y = 200 - 295 * i
    b = cn('CompositorNodeBlur', name + ' surround', -490, y)
    b.inputs['Size'].default_value = (size, size)
    plug(b, 'Image', logY)
    diff = calc('SUBTRACT', name + ' difference', logY, b.outputs[0], -255, y)
    gains.append(calc('MULTIPLY', name + ' gain', diff, fac, -40, y))
mix01 = calc('ADD', 'Small scales', gains[0], gains[1], 180, 125)
mixall = calc('ADD', 'All scales', mix01, gains[2], 405, 35)
soft = calc('TANH', 'Limit halos', mixall, None, 630, 35)
amp = calc('MULTIPLY', 'Local contrast · set to 0 to bypass', soft, 1.03, 855, 35)
mul = calc('POWER', 'Local exposure', math.e, amp, 1080, 35)
out = cn('ShaderNodeMix', 'Preserve color', 1320, 500)
out.data_type = 'RGBA'
out.blend_type = 'MULTIPLY'
out.clamp_result = False
plug(out, 0, 1.0)
plug(out, 6, base)
plug(out, 7, mul)
final = cn('NodeGroupOutput', 'To AgX', 1570, 500)
plug(final, 0, out.outputs[2])
scene.view_settings.exposure = -0.22
for v in comp.nodes:
    v.select = False
comp.nodes.active = amp.node
amp.node.select = True
amp.node.use_custom_color = True
amp.node.color = (0.16, 0.38, 0.46)

note = bpy.data.texts.new("Read me")
note.write("""V838 Monocerotis | 2002–2012

Keep V838-Mon.vdb beside this file. One scene unit equals one light-year.
+Z points to Earth, +X west and +Y north.

The volume shader models steady inverse-square illumination and
Henyey–Greenstein single scattering toward the camera. Red, green and blue
represent F814W, F606W and F435W. Each filter has a separate phase function.
The log606 and log435 grids encode local color residuals relative to F814W.
The source marker has the white-balanced, time-integrated outburst color.
Its size and intensity are illustrative. Gaps in the observations and the
multi-week flash limit depth resolution. Side views can show sampling arcs.

The shader applies white balance before projection. The compositor adjusts
local contrast in log luminance before AgX. Set the highlighted Local contrast
multiplier to zero to bypass this step.
""")

# Save once to establish the base directory for the relative OpenVDB path.
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(blend), relative_remap=False)
obj.data.filepath = "//" + vfile.name
bpy.ops.wm.save_as_mainfile(filepath=str(blend), relative_remap=False)
bpy.ops.wm.open_mainfile(filepath=str(blend))
scene = bpy.context.scene
volume = next(o.data for o in scene.objects if o.type == "VOLUME")
volume.grids.load()
assert volume.grids.is_loaded
assert {g.name for g in volume.grids} == {"density", "log606", "log435"}
assert volume.filepath == "//" + vfile.name
print("Verified reference", volume.filepath, flush=True)

# Apply preview settings only after reopening the saved full-resolution scene.
if "--" in sys.argv and "--preview" in sys.argv[sys.argv.index("--") + 1:]:
    scene.render.resolution_x = scene.render.resolution_y = 620
    scene.cycles.samples = 80
    scene.render.filepath = str(directory / "preview.png")
    bpy.ops.render.render(write_still=True)
