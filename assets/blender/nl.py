"""Shared modelling helpers for the NIGHTLINE 90 asset kits.

Axes: +Y is the direction of travel, +X is right, +Z is up, metres, origin on the ground.
The glTF exporter turns that into the engine frame (-Z forward, +X right, +Y up).

An asset is an empty named after the asset with these children:
  <asset>_LOD0, <asset>_LOD1   one joined mesh per level of detail
  emit_<kind>                  empties marking light sources; the engine adds halos and road streaks there
  anything else                articulated parts and reference points, listed in assets/blender/README.md
Material slots may only use names from assets/materials.json. Colour lives there, not in the mesh.
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
REGISTRY = {m["name"]: m for m in json.load(open(os.path.join(ROOT, "assets", "materials.json")))}
EMITTERS = {"head", "tail", "turn_l", "turn_r", "marker", "sodium", "led", "white", "red", "blue",
            "green", "strobe", "cyan", "magenta", "warm", "signal", "sign", "arrow"}


def args():
    """Command-line options after `--`: --only a,b and --preview dir."""
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    get = lambda flag: argv[argv.index(flag) + 1] if flag in argv else None
    only = get("--only")
    return (set(only.split(",")) if only else None), get("--preview")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name):
    """Blender material for a registry name, with a preview look close to the engine's."""
    spec = REGISTRY[name]
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*spec["color"], 1)
    bsdf.inputs["Roughness"].default_value = spec["rough"]
    bsdf.inputs["Metallic"].default_value = spec["metal"]
    if "emit" in spec:
        bsdf.inputs["Emission Color"].default_value = (*[c / max(spec["emit"]) for c in spec["emit"]], 1)
        bsdf.inputs["Emission Strength"].default_value = max(spec["emit"]) * 0.5
    elif spec.get("fx", "").startswith(("facade", "window", "sign", "signal", "led", "screen", "arrow")):
        bsdf.inputs["Emission Color"].default_value = (0.9, 0.7, 0.4, 1)
        bsdf.inputs["Emission Strength"].default_value = 0.25
    return m


def mesh(verts, faces, material, uvs=None, name="part"):
    """Object from raw verts and faces. `uvs` is one (u, v) per face corner, in face order."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    if uvs:
        layer = me.uv_layers.new(name="UVMap")
        for i, uv in enumerate(uvs):
            layer.data[i].uv = uv
    me.materials.append(mat(material))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def bevel(ob, width=0.02, segments=2, angle=35):
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method, mod.angle_limit = width, segments, "ANGLE", math.radians(angle)
    mod.harden_normals = False
    return ob


def box(size, at, material, bev=0.02, segments=2):
    """Box of size (x, y, z) centred at `at`, bevelled unless bev is 0."""
    x, y, z = (s / 2 for s in size)
    v = [(sx * x + at[0], sy * y + at[1], sz * z + at[2]) for sz in (-1, 1) for sy in (-1, 1) for sx in (-1, 1)]
    ob = mesh(v, [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6)], material)
    return bevel(ob, bev, segments) if bev else ob


def tube(points, radius, material, sides=8, caps=True):
    """Round tube along a polyline. `radius` may be one value or one per point."""
    pts = [Vector(p) for p in points]
    radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(pts)
    verts, faces = [], []
    ref = Vector((0, 0, 1)) if abs((pts[-1] - pts[0]).normalized().z) < 0.9 else Vector((1, 0, 0))
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = d.cross(ref).normalized()
        b = d.cross(a)
        for k in range(sides):
            t = 2 * math.pi * k / sides
            verts.append(p + (a * math.cos(t) + b * math.sin(t)) * radii[i])
    for i in range(len(pts) - 1):
        for k in range(sides):
            n = (k + 1) % sides
            faces.append((i * sides + k, i * sides + n, (i + 1) * sides + n, (i + 1) * sides + k))
    if caps:
        faces.append(tuple(range(sides - 1, -1, -1)))
        faces.append(tuple((len(pts) - 1) * sides + k for k in range(sides)))
    return mesh(verts, faces, material)


def sweep(profile, y0, y1, material, closed=True, steps=1):
    """Extrude an (x, z) profile along +Y from y0 to y1. UVs are in metres (u along y, v around the profile)."""
    n = len(profile)
    verts = [(x, y0 + (y1 - y0) * s / steps, z) for s in range(steps + 1) for x, z in profile]
    faces, uvs, run = [], [], [0.0]
    for i in range(n):
        a, b = profile[i], profile[(i + 1) % n]
        run.append(run[-1] + math.dist(a, b))
    for s in range(steps):
        ya, yb = (y0 + (y1 - y0) * t / steps for t in (s, s + 1))
        for i in range(n if closed else n - 1):
            j = (i + 1) % n
            faces.append((s * n + i, s * n + j, (s + 1) * n + j, (s + 1) * n + i))
            uvs += [(ya, run[i]), (ya, run[i + 1]), (yb, run[i + 1]), (yb, run[i])]
    return mesh(verts, faces, material, uvs)


def loft(rings, material, closed_ring=True, caps=True):
    """Skin a list of rings (equal vertex counts) into one surface."""
    n = len(rings[0])
    verts = [v for ring in rings for v in ring]
    faces = []
    for r in range(len(rings) - 1):
        for i in range(n if closed_ring else n - 1):
            j = (i + 1) % n
            faces.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
    if caps and closed_ring:
        faces.append(tuple(range(n - 1, -1, -1)))
        faces.append(tuple((len(rings) - 1) * n + i for i in range(n)))
    return mesh(verts, faces, material)


def facade(corners, material):
    """Quad (bottom-left, bottom-right, top-right, top-left seen from outside) with UVs in metres.

    The engine draws windows, lit rooms and mullions from those metres, so keep facades to flat quads.
    """
    bl, br, tr, tl = (Vector(c) for c in corners)
    w0, w1, h = (br - bl).length, (tr - tl).length, (tl - bl).length
    pad = (w0 - w1) / 2
    base = bl.z
    return mesh([bl, br, tr, tl], [(0, 1, 2, 3)], material,
                [(0, base), (w0, base), (w0 - pad, base + h), (pad, base + h)])


def panel(corners, material):
    """Quad with UVs 0..1, for sign faces, signals, LED boards and screens."""
    return mesh(corners, [(0, 1, 2, 3)], material, [(0, 0), (1, 0), (1, 1), (0, 1)])


def assign(ob, material, predicate):
    """Move the faces that satisfy predicate(face_center, face_normal) to another material slot."""
    me = ob.data
    names = [m.name for m in me.materials]
    if material not in names:
        me.materials.append(mat(material))
        names.append(material)
    slot = names.index(material)
    for p in me.polygons:
        if predicate(p.center, p.normal):
            p.material_index = slot


def mirror_x(ob):
    """Copy of an object mirrored across the YZ plane."""
    copy = ob.copy()
    copy.data = ob.data.copy()
    bpy.context.scene.collection.objects.link(copy)
    apply(copy)
    copy.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    copy.data.flip_normals()
    return copy


def apply(ob):
    """Bake modifiers and the object transform into the mesh."""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = me
    me.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    return ob


def join(objs, name, smooth_angle=38):
    """Bake and join objects into one mesh, smooth-shaded except across creases."""
    bm = bmesh.new()
    slots = []
    out = bpy.data.meshes.new(name)
    for ob in objs:
        apply(ob)
        remap = []
        for m in ob.data.materials:
            if m.name not in slots:
                slots.append(m.name)
            remap.append(slots.index(m.name))
        for p in ob.data.polygons:
            p.material_index = remap[p.material_index]
        if not ob.data.uv_layers:
            ob.data.uv_layers.new(name="UVMap")
        ob.data.uv_layers[0].name = "UVMap"
        bm.from_mesh(ob.data)
        bpy.data.objects.remove(ob)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(out)
    bm.free()
    for s in slots:
        out.materials.append(mat(s))
    out.shade_smooth()
    out.set_sharp_from_angle(angle=math.radians(smooth_angle))
    ob = bpy.data.objects.new(name, out)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def decimated(ob, name, ratio):
    """Lower-detail copy made by edge collapse. Prefer a hand-built LOD1 when the silhouette suffers."""
    copy = ob.copy()
    copy.data = ob.data.copy()
    copy.name = name
    bpy.context.scene.collection.objects.link(copy)
    copy.modifiers.new("dec", "DECIMATE").ratio = ratio
    return apply(copy)


def emit(kind, at, size=0.3, facing=None):
    """Marker for a light source. `size` is its visible width; `facing` a unit vector for directional lamps."""
    assert kind in EMITTERS, kind
    e = bpy.data.objects.new(f"emit_{kind}", None)
    e.location = at
    e["size"] = float(size)
    if facing:
        e["facing"] = [float(facing[0]), float(facing[2]), float(-facing[1])]  # engine axes
    bpy.context.scene.collection.objects.link(e)
    return e


def mark(name, at):
    """Named reference point (driver's eye, glass corner) the engine reads by node name."""
    e = bpy.data.objects.new(name, None)
    e.location = at
    bpy.context.scene.collection.objects.link(e)
    return e


def asset(name, lod0, lod1=None, emitters=(), length=None, nodes=(), **extras):
    """Group parts into an exportable asset and print its triangle counts.

    `length` marks a bendable asset: a segment spanning y = 0..length that the engine curves along the road.
    `nodes` are articulated parts (joined, with their own origin) and `mark` points, parented as they are.
    """
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    if length:
        root["length"] = float(length)
    for k, v in extras.items():
        root[k] = v
    parts = [join(lod0, f"{name}_LOD0")] if isinstance(lod0, list) else [lod0]
    if lod1:
        parts.append(join(lod1, f"{name}_LOD1") if isinstance(lod1, list) else lod1)
    for child in (*parts, *nodes, *emitters):
        child.parent = root
    print(f"ASSET {name}: " + ", ".join(f"{p.name}={len(p.data.polygons)} tris" for p in (*parts, *nodes) if p.type == "MESH"))
    return root


def export(file, bits=18):
    # Blender keeps 12 bits per position by default: 2 mm on a car, 19 mm on a 48 m segment, which opens the seams.
    from io_scene_gltf2.io.exp import meshopt
    meshopt.EXP_FILTER_BITS = bits
    # A builder that runs once per level of detail makes its lamp markers twice. Only parented ones belong to an asset.
    for o in [o for o in bpy.context.scene.objects if o.type == "EMPTY" and not o.parent and not o.children]:
        bpy.data.objects.remove(o)
    path = os.path.join(ROOT, "public", "models", file)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_yup=True, export_apply=False, export_extras=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
        export_animations=False, export_skins=False, export_morph=False,
        export_meshopt_compression_enable=True, export_meshopt_extension="EXT_meshopt_compression",
    )
    print(f"EXPORT {file}: {os.path.getsize(path) / 1024:.0f} KiB")


def preview(root, folder, views=((-0.75, -1.0, 0.45), (0.9, 1.0, 0.35), (1.0, 0.02, 0.12)), size=(900, 560)):
    """Night-lit EEVEE stills of one asset (LOD0) from the given directions."""
    os.makedirs(folder, exist_ok=True)
    scene = bpy.context.scene
    keep = {root, *root.children_recursive}
    hidden = [o for o in scene.objects if o not in keep or o.name.endswith("_LOD1")]
    for o in hidden:
        o.hide_render = True
    pts = [o.matrix_world @ Vector(c) for o in keep if o.type == "MESH" and not o.name.endswith("_LOD1") for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    centre, radius = (lo + hi) / 2, (hi - lo).length / 2
    temp = []

    def light(kind, energy, color, at, scale):
        d = bpy.data.lights.new("p", kind)
        d.energy, d.color = energy, color
        if kind == "AREA":
            d.size = scale
        o = bpy.data.objects.new("p", d)
        o.location = at
        o.rotation_euler = (centre - Vector(at)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(o)
        temp.append(o)

    r = radius
    light("AREA", 60 * r * r, (1.0, 0.72, 0.42), centre + Vector((-1.2 * r, -0.8 * r, 1.8 * r)), 1.2 * r)
    light("AREA", 45 * r * r, (0.6, 0.75, 1.0), centre + Vector((1.6 * r, 1.0 * r, 1.4 * r)), 1.5 * r)
    world = scene.world or bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.05, 0.06, 1)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 60
    cam.data.clip_end = 5000
    scene.collection.objects.link(cam)
    temp.append(cam)
    scene.camera = cam
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 24
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.exposure = 0.6
    for i, v in enumerate(views):
        d = Vector(v).normalized()
        cam.location = centre + d * radius * 3.9
        cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.abspath(os.path.join(folder, f"{root.name}_{i}.png"))
        bpy.ops.render.render(write_still=True)
    for o in temp:
        bpy.data.objects.remove(o)
    for o in hidden:
        o.hide_render = False


def build(file, builders, bits=18):
    """Run the selected builders. A full run writes the .glb; --only runs just preview.

    A builder returns one asset or a tuple of them. `bits` is the position precision; big assets need the most.
    """
    only, folder = args()
    reset()
    roots = [fn() for name, fn in builders.items() if not only or name in only]
    if folder:
        for made in roots:
            for root in made if isinstance(made, tuple) else (made,):
                preview(root, folder)
    if not only:
        export(file, bits)
