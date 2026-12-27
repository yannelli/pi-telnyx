"""Render the pi-telnyx receiver: a telephone handset cut into parallel plates, with speech running through it.

Needs Blender 5 as a Python module:
    uv venv --python 3.13 /tmp/blender && uv pip install --python /tmp/blender/bin/python bpy

    /tmp/blender/bin/python brand/render-receiver.py site out/site.png    # one still, on a transparent ground
    /tmp/blender/bin/python brand/render-receiver.py site out/site --loop # the 132 frames of the loop

The site's frames go on white, since the page multiplies them onto its paper. The green set (wide, tall, end) is
the project page on ryanyannelli.com. Both are encoded with ffmpeg at 30 fps.
"""
import math
import sys
from pathlib import Path

import bpy  # first: it puts bmesh and mathutils on the path
import bmesh
from mathutils import Matrix, Vector

CREAM_ON_GREEN = dict(body="#fbf3e2", voice="#0a0d0b", bounce="#d3e8da")
INK_ON_PAPER = dict(body="#10150f", voice="#22c47a", bounce="#f1ece0")
KEY = "#fff6ea"

# Colors, size in pixels, camera distance, the turn of the handset in degrees (x, y, z), and the camera shift.
FRAMINGS = {
    "site": dict(**INK_ON_PAPER, size=(1200, 1200), distance=14.6, turn=(-16, -34, -40), shift=(0, 0)),
    "cover": dict(**INK_ON_PAPER, size=(1920, 800), distance=27, turn=(-16, -24, -40), shift=(-0.216, -0.0265)),
    "social": dict(**INK_ON_PAPER, size=(1280, 640), distance=24.5, turn=(-16, -24, -40), shift=(-0.155, -0.03)),
    "wide": dict(**CREAM_ON_GREEN, size=(1920, 1080), distance=22.5, turn=(-16, -24, -40), shift=(-0.143, -0.031)),
    "tall": dict(**CREAM_ON_GREEN, size=(780, 1640), distance=25.5, turn=(-16, -36, -42), shift=(0.039, 0.226)),
    "banner": dict(**CREAM_ON_GREEN, size=(1280, 640), distance=24.5, turn=(-16, -24, -40), shift=(-0.155, -0.03)),
    "end": dict(**CREAM_ON_GREEN, size=(1100, 900), distance=13.5, turn=(20, -58, 34), shift=(-0.1, 0.12), quiet=True),
}
PLATES, FILL = 40, 0.58
FRAMES, STILL_PHASE = 132, 0.6

# The handset, before it is cut: half its length, then the centre, radius, and face height of each cup.
HALF, CUP_X, CUP_R, CUP_Z = 3.45, 2.42, 1.03, -1.28


def linear(color: str) -> tuple[float, float, float, float]:
    channels = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels), 1)


def smooth(a: float, b: float, x: float) -> float:
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def cross_section(x: float) -> tuple[list[tuple[float, float]], float]:
    """The outline of the handset at x, around its own middle, and the height of that middle."""
    u = min(1, abs(x) / HALF)
    top = 1.02 * math.sqrt(max(0, 1 - (u * 0.985) ** 2.6)) - 0.30
    bottom = 0.02 - 0.30 * u * u
    handle = 0.50 - 0.06 * (1 - u)
    cup = math.sqrt(max(0, CUP_R**2 - (abs(x) - CUP_X) ** 2))
    if cup > 0.05:
        reach = 0.62 if abs(x) < CUP_X else 0.5
        bottom += (CUP_Z - bottom) * smooth(0, reach, cup / CUP_R)
    middle, half_height = (top + bottom) / 2, (top - bottom) / 2
    points = []
    for i in range(220):
        a = 2 * math.pi * i / 220
        y, z = (math.copysign(abs(v) ** (2 / 3), v) for v in (math.cos(a), math.sin(a)))
        width = handle
        if cup > 0.05:
            flare = 1 - smooth(CUP_Z + 0.25, CUP_Z + 1.55, middle + z * half_height)
            width += (max(cup, handle * 0.55) - handle) * flare
        points.append((y * width, z * half_height))
    return points, middle


def add_plate(x: float, thickness: float, root: bpy.types.Object, scene: bpy.types.Scene) -> bpy.types.Object:
    points, middle = cross_section(x)
    mesh = bpy.data.meshes.new("plate")
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new((-thickness / 2, y, z)) for y, z in points])
    side = bmesh.ops.extrude_face_region(bm, geom=[face])["geom"]
    bmesh.ops.translate(bm, vec=(thickness, 0, 0), verts=[v for v in side if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    plate = bpy.data.objects.new("plate", mesh)
    scene.collection.objects.link(plate)
    bevel = plate.modifiers.new("bevel", "BEVEL")
    bevel.width, bevel.segments, bevel.limit_method, bevel.angle_limit = thickness * 0.2, 5, "ANGLE", math.radians(50)
    plate.modifiers.new("normals", "WEIGHTED_NORMAL")
    material = bpy.data.materials.new("enamel")
    material.use_nodes = True
    shader = material.node_tree.nodes["Principled BSDF"].inputs
    shader["Roughness"].default_value = 0.36
    shader["Coat Weight"].default_value = 0.45
    shader["Coat Roughness"].default_value = 0.08
    mesh.materials.append(material)
    plate.parent, plate.location = root, (x, 0, middle)
    return plate


def speak(plates: list[bpy.types.Object], phase: float, framing: dict) -> None:
    """Put a burst of speech at phase along the handset: ripples under one envelope, in the voice color at its peak."""
    body, voice = linear(framing["body"]), linear(framing["voice"])
    for i, plate in enumerate(plates):
        d = (i + 0.5) / PLATES - phase
        envelope = math.exp(-((d / 0.075) ** 2))
        swell = 1 + 0.2 * envelope * (0.55 + 0.45 * math.cos(2 * math.pi * d / 0.083))
        plate.scale = (1, swell, swell)
        mix = smooth(0.42, 0.66, envelope)
        shader = plate.data.materials[0].node_tree.nodes["Principled BSDF"].inputs
        shader["Base Color"].default_value = [a + (b - a) * mix for a, b in zip(body, voice)]


def add_light(scene: bpy.types.Scene, location: tuple, size: tuple, power: float, color: str = "#ffffff") -> None:
    light = bpy.data.lights.new("light", "AREA")
    light.shape, light.energy, light.color = "RECTANGLE", power * 0.52, linear(color)[:3]
    light.size, light.size_y = size
    lamp = bpy.data.objects.new("light", light)
    lamp.location = location
    lamp.rotation_euler = (-Vector(location)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(lamp)


def build(framing: dict, samples: int) -> tuple[bpy.types.Scene, list[bpy.types.Object]]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    if sys.platform == "darwin":
        cycles = bpy.context.preferences.addons["cycles"].preferences
        cycles.compute_device_type = "METAL"
        cycles.get_devices()
        for device in cycles.devices:
            device.use = device.type == "METAL"
        scene.cycles.device = "GPU"
    scene.cycles.samples, scene.cycles.use_denoising = samples, True
    scene.render.resolution_x, scene.render.resolution_y = framing["size"]
    scene.render.film_transparent = scene.render.use_persistent_data = True
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"

    root = bpy.data.objects.new("receiver", None)
    scene.collection.objects.link(root)
    span = HALF * 2 - 0.12
    pitch = span / PLATES
    plates = [add_plate(-span / 2 + (i + 0.5) * pitch, pitch * FILL, root, scene) for i in range(PLATES)]
    x, y, z = (Matrix.Rotation(math.radians(a), 4, axis) for a, axis in zip(framing["turn"], "XYZ"))
    root.matrix_world = x @ y @ z

    camera = bpy.data.cameras.new("camera")
    camera.lens, (camera.shift_x, camera.shift_y) = 70, framing["shift"]
    scene.camera = bpy.data.objects.new("camera", camera)
    scene.camera.location, scene.camera.rotation_euler = (0, -framing["distance"], 0), (math.pi / 2, 0, 0)
    scene.collection.objects.link(scene.camera)

    add_light(scene, (-5, -5, 8), (4, 1.8), 1500, KEY)
    add_light(scene, (7, -3, 3), (1.4, 6), 420)
    add_light(scene, (-8, 1, -1), (1.2, 6), 300)
    add_light(scene, (0, 6, 6), (7, 1.5), 500)
    add_light(scene, (2, -6, -7), (7, 7), 260, framing["bounce"])
    scene.world = bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = [0.46 * c for c in linear(framing["bounce"])[:3]] + [1]
    return scene, plates


def loop_phase(frame: int) -> float:
    """Out through one end, a beat of silence, and back."""
    t = frame / FRAMES
    half = (t * 2) % 1
    phase = -0.24 + 1.48 * (0.75 * half + 0.25 * smooth(0, 1, half))
    return phase if t < 0.5 else 1 - phase


def main() -> None:
    name, out, loop = sys.argv[1], Path(sys.argv[2]).resolve(), "--loop" in sys.argv
    framing = FRAMINGS[name]
    scene, plates = build(framing, samples=32 if loop else 128)
    for frame in range(FRAMES) if loop else [None]:
        path = out if frame is None else out / f"{frame:03d}.png"
        # A stopped loop picks up where it left off.
        if frame is not None and path.exists():
            continue
        scene.render.filepath = str(path)
        speak(plates, loop_phase(frame) if frame is not None else -9 if framing.get("quiet") else STILL_PHASE, framing)
        bpy.ops.render.render(write_still=True)


main()
