"""Render the artwork for brand/covers.html and the website using Blender 5.3.1's Python module.

    python brand/render-receiver.py
    cd site/public/assets && magick receiver.webp -resize 50% -quality 82 receiver-small.webp

The website and the extension only use the exported images. Blender isn't a build dependency.
"""
import math
import sys
from pathlib import Path
from typing import NamedTuple

import bpy
import bmesh
from mathutils import Matrix, Vector

PLATES, FILL = 40, 0.58

# The handset, before it is cut: half its length, then the centre, radius, and face height of each cup.
HALF, CUP_X, CUP_R, CUP_Z = 3.45, 2.42, 1.03, -1.28

# Where each lamp sits, its size, and its power. A palette sets the colors.
LAMPS = [
    ((-5, -5, 8), (4, 1.8), 499),
    ((7, -3, 3), (1.4, 6), 140),
    ((-8, 1, -1), (1.2, 6), 100),
    ((0, 6, 6), (7, 1.5), 166),
    ((2, -6, -7), (7, 7), 87),
    ((3, 1, 6), (1, 7), 442),
    ((-5, -2, 0), (0.4, 7), 203),
    ((3, -5, -3), (3, 1), 276),
    ((-2, -7, 2), (0.3, 8), 120),
    ((-1, 2, -6), (4, 1.5), 416),
]


class Palette(NamedTuple):
    body: str
    voice: str
    sky: str
    lamps: tuple[str, ...]


COBALT = Palette("#0b509f", "#74ffcf", "#87aac5", (
    "#fff6ea", "#ffffff", "#ffffff", "#ffffff", "#87aac5", "#a7ffef", "#cefffa", "#72f9e1", "#dbf9ff", "#64b4ff",
))
# Two of the pi-rust icon's colors. Its third, #a33b1a, comes from the shading between the plates.
RUST = Palette("#de5e28", "#e6984f", "#c9a68c", (
    "#fff6ea", "#ffffff", "#ffffff", "#ffffff", "#c9a68c", "#ffe3c4", "#fff0df", "#ffbf85", "#fff6ea", "#ff9a62",
))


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
    material = bpy.data.materials.new("cobalt")
    shader = material.node_tree.nodes["Principled BSDF"].inputs
    shader["Metallic"].default_value = 0.71
    shader["Roughness"].default_value = 0.25
    shader["Coat Weight"].default_value = 0.38
    shader["Coat Roughness"].default_value = 0.15
    mesh.materials.append(material)
    plate.parent, plate.location = root, (x, 0, middle)
    return plate


def speak(plates: list[bpy.types.Object], phase: float, palette: Palette) -> None:
    """Put a burst of speech at phase along the handset: ripples under one envelope, in the voice color at its peak."""
    body, voice = linear(palette.body), linear(palette.voice)
    for i, plate in enumerate(plates):
        d = (i + 0.5) / PLATES - phase
        envelope = math.exp(-((d / 0.075) ** 2))
        swell = 1 + 0.2 * envelope * (0.55 + 0.45 * math.cos(2 * math.pi * d / 0.083))
        plate.scale = (1, swell, swell)
        mix = smooth(0.42, 0.66, envelope)
        shader = plate.data.materials[0].node_tree.nodes["Principled BSDF"].inputs
        shader["Base Color"].default_value = [a + (b - a) * mix for a, b in zip(body, voice)]


def add_light(scene: bpy.types.Scene, location: tuple, size: tuple, power: float, color: str) -> None:
    light = bpy.data.lights.new("light", "AREA")
    light.shape, light.energy, light.color = "RECTANGLE", power, linear(color)[:3]
    light.size, light.size_y = size
    lamp = bpy.data.objects.new("light", light)
    lamp.location = location
    lamp.rotation_euler = (-Vector(location)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(lamp)


def render(
    path: Path, palette: Palette, size: tuple[int, int], turn: tuple, lens: float, shift: tuple, roll: float = 0, quality: int = 96
) -> None:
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
    scene.cycles.samples, scene.cycles.use_denoising = 128, True
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 200
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    image = scene.render.image_settings
    image.file_format, image.color_mode, image.quality = "WEBP", "RGBA", quality

    root = bpy.data.objects.new("receiver", None)
    scene.collection.objects.link(root)
    span = HALF * 2 - 0.12
    pitch = span / PLATES
    plates = [add_plate(-span / 2 + (i + 0.5) * pitch, pitch * FILL, root, scene) for i in range(PLATES)]
    x, y, z = (Matrix.Rotation(math.radians(a), 4, axis) for a, axis in zip(turn, "XYZ"))
    root.matrix_world = x @ y @ z

    camera = bpy.data.cameras.new("camera")
    camera.lens, (camera.shift_x, camera.shift_y) = lens, shift
    scene.camera = bpy.data.objects.new("camera", camera)
    scene.camera.location, scene.camera.rotation_euler = (0, -12.6, 0), (math.pi / 2, math.radians(roll), 0)
    scene.collection.objects.link(scene.camera)

    speak(plates, 0.438, palette)
    for (location, area, power), color in zip(LAMPS, palette.lamps, strict=True):
        add_light(scene, location, area, power, color)

    scene.world = bpy.data.worlds.new("world")
    sky = scene.world.node_tree.nodes["Background"].inputs
    sky[0].default_value, sky[1].default_value = linear(palette.sky), 0.46
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    brand = Path(__file__).resolve().parent
    site = brand.parent / "site/public/assets"
    render(brand / "social.webp", COBALT, (1280, 640), (12, -22, 39), 35.5, (-0.249, -0.062))
    render(brand / "cover.webp", COBALT, (1920, 800), (-6, -18, 38), 67.22, (-0.436, -0.051))
    render(site / "receiver.webp", RUST, (1240, 1160), (-2, -18, 42), 94, (-0.2, -0.02), roll=16, quality=82)
    render(site / "receiver-end.webp", RUST, (800, 440), (-6, 18, -38), 64, (0.27, 0.09), roll=-14, quality=82)
