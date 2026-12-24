"""Highway kit: road furniture, gantries, bridges and rail for the NIGHTLINE 90 corridor.

Geometry goes through `Shape`, which collects faces of many parts in one mesh. Every closed part is
oriented by its signed volume, so windings never depend on the order points are listed in.
Each builder has a make(lod) function: lod 0 is the full model, lod 1 keeps silhouette and lamps.
"""
import math
import os
import random
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bmesh
import bpy
from mathutils import Matrix, Vector

import nl

V = Vector
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))
DOWN, BACK = (0, 0, -1), (0, -1, 0)
METRIC = {name for name, spec in nl.REGISTRY.items() if spec.get("fx") == "concrete"}

# Rail datum shared by the track, viaduct, station and train.
RAIL_AT = 0.75
TRACK_X, TRACK_RAIL_Z = 3.7, 0.52
GUIDE_X, GUIDE_RAIL_Z = 2.05, 7.80
PLATFORM_Z = TRACK_RAIL_Z + 1.10

PIERS = (-36.5, -16.0, -3.0, 23.0)
SPAN = (-42.0, 27.0)


def spread(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def turn(degrees, axis="Z"):
    return Matrix.Rotation(math.radians(degrees), 4, axis)


def move(x, y=0.0, z=0.0):
    return Matrix.Translation((x, y, z))


class Shape:
    """Mesh under construction: faces with a material, optional UVs and a smoothing angle (0 = flat)."""

    def __init__(self):
        self.verts, self.faces, self.mats, self.uvs, self.smooth = [], [], [], [], []

    def add(self, verts, faces, material, smooth=0, uvs=None):
        base, at = len(self.verts), 0
        self.verts += [V(v) for v in verts]
        for f in faces:
            self.faces.append([base + i for i in f])
            self.mats.append(material)
            self.smooth.append(smooth)
            self.uvs.append(list(uvs[at:at + len(f)]) if uvs else None)
            at += len(f)

    def place(self, other, matrix=Matrix.Identity(4)):
        base, flip = len(self.verts), matrix.determinant() < 0
        self.verts += [matrix @ v for v in other.verts]
        for f, m, s, uv in zip(other.faces, other.mats, other.smooth, other.uvs):
            f = [base + i for i in f]
            self.faces.append(f[::-1] if flip else f)
            self.uvs.append(uv[::-1] if flip and uv else uv)
            self.mats.append(m)
            self.smooth.append(s)

    # Solids

    def convex(self, verts, faces, material, smooth=0):
        """Add a convex part, turning every face away from the centroid."""
        verts = [V(v) for v in verts]
        mid = sum(verts, V()) / len(verts)
        out = []
        for f in faces:
            a, b, c = (verts[i] for i in f[:3])
            out.append(f if (b - a).cross(c - b).dot(a - mid) > 0 else f[::-1])
        self.add(verts, out, material, smooth)

    def box(self, size, at, material, chamfer=0.0, skip="", rot=None):
        """Box centred at `at`. `skip` drops hidden faces: lower case for the negative side, e.g. "z" = bottom."""
        h, at = V(size) / 2, V(at)
        fix = (lambda p: at + rot @ p) if rot else (lambda p: at + p)
        corners = [V((x, y, z)) for z in (-1, 1) for y in (-1, 1) for x in (-1, 1)]
        ring = {0: ((0, 4, 6, 2), (1, 3, 7, 5)), 1: ((0, 1, 5, 4), (2, 6, 7, 3)), 2: ((0, 2, 3, 1), (4, 5, 7, 6))}
        if not chamfer:
            faces = [ring[k][s] for k in range(3) for s in (0, 1) if ("xyz"[k] if s == 0 else "XYZ"[k]) not in skip]
            verts = [fix(V((c.x * h.x, c.y * h.y, c.z * h.z))) for c in corners]
            self.add(verts, faces, material)
            return
        verts = [fix(V([c[i] * (h[i] - (0 if i == k else chamfer)) for i in range(3)])) for c in corners for k in range(3)]
        faces = [[i * 3 + k for i in ring[k][s]] for k in range(3) for s in (0, 1)
                 if ("xyz"[k] if s == 0 else "XYZ"[k]) not in skip]
        for m in range(3):
            k, l = (i for i in range(3) if i != m)
            for a in range(8):
                b = a | (1 << m)
                if a != b:
                    faces.append((a * 3 + k, b * 3 + k, b * 3 + l, a * 3 + l))
        faces += [(i * 3, i * 3 + 1, i * 3 + 2) for i in range(8)]
        self.convex(verts, faces, material)

    def loft(self, rings, material, smooth=0, caps=(True, True), closed=False):
        """Skin closed rings of equal length into a solid. `closed` joins the last ring to the first."""
        n, count = len(rings[0]), len(rings)
        verts = [V(p) for ring in rings for p in ring]
        sides = [(r * n + i, r * n + (i + 1) % n, (r + 1) % count * n + (i + 1) % n, (r + 1) % count * n + i)
                 for r in range(count if closed else count - 1) for i in range(n)]
        ends = [] if closed else [tuple(range(n - 1, -1, -1)), tuple((count - 1) * n + i for i in range(n))]
        mid = sum(verts, V()) / len(verts)
        volume = 0.0
        for f in (*sides, *ends):
            for i in range(1, len(f) - 1):
                volume += (verts[f[0]] - mid).dot((verts[f[i]] - mid).cross(verts[f[i + 1]] - mid))
        wind = (lambda f: f) if volume > 0 else (lambda f: f[::-1])
        self.add(verts, [wind(f) for f in sides], material, smooth)
        self.add(verts, [wind(f) for f, on in zip(ends, caps) if on], material)

    def prism(self, points, along, material, smooth=0, caps=(True, True)):
        """Extrude a planar polygon by a vector."""
        self.loft([points, [V(p) + V(along) for p in points]], material, smooth, caps)

    def sweep(self, profile, y0, y1, material, smooth=0, steps=1, caps=(False, False)):
        """Extrude an (x, z) polygon along +Y."""
        self.loft([[(x, y, z) for x, z in profile] for y in spread(y0, y1, steps + 1)], material, smooth, caps)

    def bar(self, a, b, w, h, material, up=Z, caps=False):
        """Rectangular member from a to b; `h` is measured along `up`."""
        a, b = V(a), V(b)
        d = (b - a).normalized()
        side = d.cross(up).normalized() * (w / 2)
        top = side.cross(d).normalized() * (h / 2)
        ring = [side + top, side - top, -side - top, -side + top]
        self.loft([[a + r for r in ring], [b + r for r in ring]], material, caps=(caps, caps))

    def tube(self, points, radius, material, sides=8, caps=False, smooth=100, closed=False):
        """Round member along a polyline, with a twist-free frame. One radius, or one per point."""
        pts = [V(p) for p in points]
        radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(pts)
        n = len(pts)
        dirs = []
        for i in range(n):
            before = pts[i] - pts[i - 1] if i or closed else pts[1] - pts[0]
            after = pts[(i + 1) % n] - pts[i] if i < n - 1 or closed else before
            dirs.append((before.normalized() + after.normalized()).normalized())
        side = dirs[0].cross(Y if abs(dirs[0].y) < 0.9 else X).normalized()
        rings = []
        for p, d, r in zip(pts, dirs, radii):
            side = (side - d * side.dot(d)).normalized()
            other = d.cross(side)
            rings.append([p + (side * math.cos(t) + other * math.sin(t)) * r
                          for t in (2 * math.pi * (k + 0.5) / sides for k in range(sides))])
        self.loft(rings, material, smooth, (caps, caps), closed)

    def lathe(self, profile, material, at=(0, 0, 0), sides=12, smooth=50, rot=None, caps=(True, True), squash=(1, 1)):
        """Surface of revolution from (radius, height) pairs, optionally rotated about `at`."""
        at = V(at)
        rings = []
        for r, z in profile:
            ring = [V((r * squash[0] * math.cos(t), r * squash[1] * math.sin(t), z))
                    for t in (2 * math.pi * (k + 0.5) / sides for k in range(sides))]
            rings.append([at + (rot @ p if rot else p) for p in ring])
        self.loft(rings, material, smooth, caps)

    # Sheets

    def quad(self, corners, material):
        """Face with UVs 0..1: bottom-left, bottom-right, top-right, top-left as seen by the viewer."""
        self.add(corners, [(0, 1, 2, 3)], material, uvs=[(0, 0), (1, 0), (1, 1), (0, 1)])

    def sheet(self, points, material, both=True):
        """Thin plate without edges, visible from both sides unless `both` is off."""
        idx = list(range(len(points)))
        self.add(points, [idx], material)
        if both:
            self.add(points, [idx[::-1]], material)

    def window(self, corners, material="window_cabin"):
        """Glazing quad with UVs in metres."""
        a, b, c, d = (V(p) for p in corners)
        w, h, z = (b - a).length, (d - a).length, a.z
        self.add((a, b, c, d), [(0, 1, 2, 3)], material, uvs=[(0, z), (w, z), (w, z + h), (0, z + h)])

    # Hardware

    def studs(self, points, material="steel", r=0.022, h=0.06):
        for p in points:
            self.box((2 * r, 2 * r, h), V(p) + Z * (h / 2), material, skip="z")

    def object(self, name):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        slots = list(dict.fromkeys(self.mats))
        for s in slots:
            me.materials.append(nl.mat(s))
        me.polygons.foreach_set("material_index", [slots.index(m) for m in self.mats])
        me.update()
        layer, flat = me.uv_layers.new(name="UVMap"), []
        for p, m, uv in zip(me.polygons, self.mats, self.uvs):
            if uv is None and m in METRIC:
                n = [abs(c) for c in p.normal]
                u, v = (0, 1) if n[2] >= max(n[:2]) else (1, 2) if n[0] >= n[1] else (0, 2)
                uv = [(self.verts[i][u], self.verts[i][v]) for i in p.vertices]
            for pair in uv or [(0.0, 0.0)] * len(p.vertices):
                flat += pair
        layer.data.foreach_set("uv", flat)
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        crease = [math.radians(s) for s in self.smooth]
        for f in bm.faces:
            f.smooth = crease[f.index] > 0
        for e in bm.edges:
            if len(e.link_faces) == 2:
                e.smooth = e.calc_face_angle(0) <= min(crease[f.index] for f in e.link_faces)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def finish(name, make, lamps=(), lod1=False, **extras):
    return nl.asset(name, make(0).object(f"{name}_LOD0"), make(1).object(f"{name}_LOD1") if lod1 else None,
                    emitters=[nl.emit(*lamp) for lamp in lamps], **extras)


# Shared parts

def footing(s, at, pole, lod, bolts=8, material="steel", rise=0.35):
    """Drilled shaft, base plate, anchor nuts and gusset fins under a round pole of radius `pole`."""
    x, y, z = at
    plate = pole * 1.9 + 0.06
    s.lathe([(plate * 1.35, z), (plate * 1.35, z + rise - 0.04), (plate * 1.28, z + rise)], "concrete", (x, y, 0),
            8 if lod else 12, caps=(False, True))
    if lod:
        return
    top = z + rise + 0.05
    s.lathe([(plate * 1.12, top), (plate * 1.12, top + 0.045)], material, (x, y, 0), 8, smooth=0)
    for k in range(bolts):
        t = 2 * math.pi * (k + 0.5) / bolts
        c, q = math.cos(t), math.sin(t)
        s.studs([(x + c * plate * 0.92, y + q * plate * 0.92, top - 0.05)], material, 0.024, 0.15)
        if k % 2:
            t -= math.pi / bolts
            c, q = math.cos(t), math.sin(t)
            s.sheet([(x + c * r, y + q * r, h) for r, h in
                     ((pole * 0.9, top + 0.04), (plate * 1.02, top + 0.04), (pole * 0.95, top + 0.32))], material)


def hand_hole(s, at, material="steel"):
    s.box((0.13, 0.03, 0.24), at, material, 0.012)
    s.box((0.03, 0.02, 0.03), V(at) + V((0, -0.02, 0.08)), "steel_dark", skip="Y")


def cobra(s, tip, side, lamp, lod, scale=1.0):
    """Cobra-head luminaire ending at `tip`, pointing along +X or -X. Returns the lens centre."""
    tip = V(tip)
    at = lambda t, y, z: tip + V((side * (t - 0.86) * scale, y * scale, z * scale))
    body = [(0.0, 0.045, 0.045, -0.045), (0.16, 0.055, 0.055, -0.05), (0.30, 0.12, 0.085, -0.055),
            (0.52, 0.17, 0.095, -0.055), (0.74, 0.14, 0.07, -0.05), (0.86, 0.055, 0.02, -0.04)]
    if lod:
        body = [body[0], body[3], body[5]]
    section = [(-1, 0), (-0.75, 0.75), (0, 1), (0.75, 0.75), (1, 0), (0.8, -1), (-0.8, -1)]
    if lod:
        section = [(-1, 0), (0, 1), (1, 0), (0.8, -1), (-0.8, -1)]
    s.loft([[at(t, y * w, z * (up if z > 0 else -low)) for y, z in section] for t, w, up, low in body], "steel", 45)
    bowl = [(1.0, -0.05), (0.86, -0.12), (0.45, -0.155)] if not lod else [(1.0, -0.05), (0.6, -0.15)]
    s.lathe([(r * 0.14 * scale, z * scale) for r, z in bowl], lamp, at(0.56, 0, 0), 6 if lod else 10,
            smooth=70, caps=(False, True), squash=(1.45, 1))
    if not lod:
        s.lathe([(0.03, 0.09), (0.03, 0.15), (0.02, 0.165)], "steel_dark", at(0.40, 0, 0), 6)
        s.box((0.05 * scale, 0.25 * scale, 0.02), at(0.31, 0, -0.06), "steel_dark")
    return at(0.56, 0, -0.12)


def flood(s, at, heading, tilt, lod, lamp="lamp_sodium"):
    """Round area flood tilted `tilt` degrees from straight down toward `heading` degrees. Returns lens centre, axis."""
    rot = (turn(heading) @ turn(-tilt, "Y")).to_3x3()
    n = 6 if lod else 10
    if lod:
        s.lathe([(0.10, 0.34), (0.29, 0.0)], "steel_dark", at, n, rot=rot, caps=(True, False))
    else:
        s.lathe([(0.09, 0.46), (0.12, 0.44), (0.13, 0.26), (0.27, 0.06), (0.30, 0.0), (0.27, 0.0)],
                "steel_dark", at, n, rot=rot, caps=(True, False))
    s.lathe([(0.27, 0.0), (0.20, -0.045), (0.08, -0.06)] if not lod else [(0.28, 0.0), (0.1, -0.05)],
            lamp, at, n, smooth=70, rot=rot, caps=(False, True))
    axis = rot @ V(DOWN)
    return V(at) + axis * 0.06, axis


def box_truss(s, x0, x1, bays, half_y, z0, z1, lod, chord=0.085, web=0.042, material="steel"):
    """Four-chord tubular space truss along X with N-braced faces, gusset plates and bolted chord splices."""
    xs = spread(x0, x1, bays + 1)
    cs, ws = (4, 3) if lod else (8, 5)
    for y in (-half_y, half_y):
        for z in (z0, z1):
            s.tube([(x0, y, z), (x1, y, z)], chord, material, cs)
    tie = lambda a, b, r=web, n=ws: s.tube([a, b], r, material, n)
    for i, x in enumerate(xs):
        up = i % 2 == 0
        for y in (-half_y, half_y):
            tie((x, y, z0), (x, y, z1))
            if i < bays:
                tie((x, y, z0 if up else z1), (xs[i + 1], y, z1 if up else z0))
        if lod and i % 2:
            continue
        for z in (z0, z1):
            tie((x, -half_y, z), (x, half_y, z), web * 0.85, min(ws, 4))
            if i < bays and not lod:
                q = half_y if up else -half_y
                tie((x, -q, z), (xs[i + 1], q, z), web * 0.75, 4)
    if lod:
        return
    for i, x in enumerate(xs):
        for y in (-half_y, half_y):
            for z, d in ((z0, 1), (z1, -1)):
                w = 0.27 if (i % 2 == 0) == (d > 0) else 0.15
                s.sheet([(x - w, y, z + d * 0.06), (x + w, y, z + d * 0.06),
                         (x + w * 0.62, y, z + d * 0.30), (x - w * 0.62, y, z + d * 0.30)], material)
    for x in spread(x0, x1, 4 if x1 - x0 > 20 else 3)[1:-1]:
        for y in (-half_y, half_y):
            for z in (z0, z1):
                s.lathe([(chord * 1.75, 0), (chord * 1.75, 0.07)], material, (x + 0.35, y, z), 8, smooth=0,
                        rot=turn(90, "Y").to_3x3())


def grating(s, x0, x1, y0, y1, z, lod, pitch=1.0):
    """Bar-grating walkway along X: edge channels, bearing bars and cross bars with daylight between them."""
    if lod:
        s.box((x1 - x0, y1 - y0, 0.05), ((x0 + x1) / 2, (y0 + y1) / 2, z), "steel_dark", skip="xX")
        return
    for y in (y0, y1):
        s.box((x1 - x0, 0.035, 0.12), ((x0 + x1) / 2, y, z), "steel")
    for y in spread(y0, y1, 6)[1:-1]:
        s.box((x1 - x0, 0.03, 0.03), ((x0 + x1) / 2, y, z + 0.03), "steel_dark", skip="xX")
    for x in spread(x0, x1, round((x1 - x0) / pitch) + 1):
        s.box((0.05, y1 - y0, 0.05), (x, (y0 + y1) / 2, z - 0.02), "steel", skip="yY")


def handrail(s, points, height, lod, material="steel", r=0.021, rails=(1.0, 0.52), every=1):
    """Posts and rails along a polyline of base points."""
    pts = [V(p) for p in points]
    for f in rails[:1] if lod else rails:
        s.tube([p + Z * height * f for p in pts], r * (1.5 if lod else 1), material, 3 if lod else 5)
    for p in pts[::every]:
        s.tube([p, p + Z * height], r, material, 3 if lod else 4)


def camera_pod(s, at, aim=-1, size=0.34, hang=False):
    """Traffic camera in a weather housing with sun hood, looking along Y * aim, on a mast or hung from above."""
    x, y, z = at
    s.box((0.13, size, 0.13), at, "trailer")
    s.box((0.15, size * 1.1, 0.012), (x, y + aim * 0.05, z + 0.08), "steel")
    f = y + aim * (size / 2 + 0.004)
    s.lathe([(0.05, 0), (0.045, 0.012)], "glass", (x, f, z), 6, rot=turn(90 if aim < 0 else -90, "X").to_3x3(), caps=(False, True))
    s.box((0.05, 0.05, 0.14), (x, y, z + (0.14 if hang else -0.12)), "steel_dark", skip="zZ")


def curved_fence(s, along, base, top, toward, stations, lod, reach=0.55):
    """Fence posts that curl over the road, plus rails. `along(t, offset, z)` maps to world space."""
    curl = [(0.0, base), (0.0, top - reach)] + [(reach - reach * math.cos(a), top - reach + reach * math.sin(a))
                                                for a in ((1.25,) if lod else (0.55, 1.25))]
    for t in stations:
        s.tube([along(t, toward * o, z) for o, z in curl], 0.033, "steel", 3 if lod else 4)
    return curl


# Sign structures

def gantry_truss():
    def make(lod):
        s = Shape()
        hy, z0, z1 = 0.72, 5.885, 7.515
        box_truss(s, -14.86, 14.86, 12, hy, z0, z1, lod)
        for side in (-1, 1):
            x = side * 15.0
            for y in (-hy, hy):
                s.tube([(x, y, 0.3), (x, y, 7.78)], 0.165, "steel", 6 if lod else 12)
                footing(s, (x, y, 0.42), 0.165, lod, 6, rise=0.3)
                if not lod:
                    s.lathe([(0.19, 7.76), (0.08, 7.86)], "steel", (x, y, 0), 10)
                    for z in (z0, z1):
                        s.lathe([(0.21, -0.03), (0.21, 0.03)], "steel", (x - side * 0.19, y, z), 8, 0,
                                turn(90, "Y").to_3x3())
                        s.box((0.44, 0.03, 0.34), (x - side * 0.12, y, z), "steel")
            s.box((1.1, 2.7, 0.46), (x, 0, 0.23), "concrete", 0.05, skip="z") if lod == 0 else \
                s.box((1.1, 2.7, 0.46), (x, 0, 0.23), "concrete", skip="z")
            levels = (0.95, 2.6, 4.25, z0)
            for a, b in zip(levels, levels[1:]):
                q = hy if levels.index(a) % 2 else -hy
                s.tube([(x, -q, a), (x, q, b)], 0.05, "steel", 3 if lod else 6)
                s.tube([(x, -hy, b), (x, hy, b)], 0.05, "steel", 3 if lod else 6)
                if not lod:
                    for y in (-hy, hy):
                        k = -1 if y > 0 else 1
                        s.sheet([(x, y + k * 0.12, b - 0.24), (x, y + k * 0.40, b - 0.05),
                                 (x, y + k * 0.40, b + 0.05), (x, y + k * 0.12, b + 0.24)], "steel")
        if lod:
            return s
        # Inspection plank and cable tray between the lower chords, with the drop down the right end frame.
        grating(s, -14.6, 14.6, -0.02, 0.5, 6.0, lod, 2.43)
        handrail(s, [(x, 0.5, 6.05) for x in spread(-14.6, 14.6, 8)], 1.0, lod, rails=(1.0,))
        s.tube([(-14.6, 0.86, 6.02), (14.7, 0.86, 6.02), (14.9, 0.93, 5.8), (14.9, 0.93, 0.95)], 0.032, "steel_dark", 5)
        s.tube([(-6.0, 0.86, 6.12), (14.76, 0.86, 6.12), (15.05, 0.93, 5.8), (15.05, 0.93, 0.95)], 0.024, "steel_dark", 5)
        for x in spread(-13.9, 13.9, 6):
            s.box((0.04, 0.05, 0.24), (x, 0.84, 6.02), "steel", skip="yY")
        for x in (-8.5, 0.4, 9.2):
            s.box((0.42, 0.18, 0.5), (x, 0.9, 6.42), "steel", 0.02)
        s.box((0.62, 0.4, 1.05), (14.95, 1.16, 1.02), "trailer", 0.03)
        s.box((0.7, 0.48, 0.05), (14.95, 1.16, 1.57), "steel")
        camera_pod(s, (12.6, -0.72, 7.85))
        s.lathe([(0.03, 7.5), (0.03, 7.74)], "steel", (12.6, -0.72, 0), 6)
        return s

    return finish("gantry_truss", make, lod1=True)


def gantry_smart():
    lanes = spread(-12.95, 12.95, 8)

    def make(lod):
        s = Shape()
        hy, z0, z1, bays = 0.36, 5.88, 6.72, 20
        xs = spread(-14.75, 14.75, bays + 1)
        for y in (-hy, hy):
            for z in (z0, z1):
                s.box((29.5, 0.15, 0.15), (0, y, z), "steel", skip="xX")
        tie = lambda a, b, r=0.034: s.tube([a, b], r, "steel", 3 if lod else 5)
        step = 2 if lod else 1
        for i in range(0, bays, step):
            a, b, m = xs[i], xs[i + step], (xs[i] + xs[i + step]) / 2
            for y in (-hy, hy):
                tie((a, y, z0), (m, y, z1))
                tie((m, y, z1), (b, y, z0))
            if not lod:
                tie((a, -hy, z1), (b, hy, z1) if i % 2 else (a, hy, z1), 0.028)
                tie((a, -hy, z0), (a, hy, z0), 0.028)
        # Tapered box columns with a bolted knee, one shaft each, so the frame reads lighter than the sign trusses.
        for side in (-1, 1):
            x = side * 15.0
            ring = lambda z, w, d: [(x + a * w, b * d, z) for a, b in
                                    ((-1, -0.7), (-0.7, -1), (0.7, -1), (1, -0.7), (1, 0.7), (0.7, 1), (-0.7, 1), (-1, 0.7))]
            s.loft([ring(0.5, 0.27, 0.42), ring(5.5, 0.19, 0.34), ring(6.98, 0.19, 0.42)], "steel")
            s.box((1.0, 1.5, 0.5), (x, 0, 0.25), "concrete", 0 if lod else 0.05, skip="" if not lod else "z")
            s.prism([(x - side * 0.18, -0.05, 5.78), (x - side * 0.18, -0.05, 4.85), (x - side * 1.15, -0.05, 5.80)],
                    (0, 0.1, 0), "steel")
            if lod:
                continue
            s.box((0.78, 1.06, 0.045), (x, 0, 0.55), "steel")
            s.studs([(x + a * 0.33, b, 0.55) for a in (-1, 1) for b in (-0.46, -0.16, 0.16, 0.46)], h=0.12)
            s.box((0.44, 0.92, 0.04), (x, 0, 7.0), "steel")
            for z in (z0, z1):
                s.box((0.05, 1.0, 0.36), (x - side * 0.235, 0, z), "steel")
            hand_hole(s, (x, -0.41, 1.2), "steel_dark")
        # Walkway on the downstream side, brackets every second panel.
        grating(s, -14.3, 14.3, 0.62, 1.32, 5.98, lod, 1.9)
        handrail(s, [(x, 1.32, 6.04) for x in spread(-14.3, 14.3, 7 if lod else 11)], 1.07, lod)
        if lod:
            for x in lanes:
                s.box((0.3, 0.16, 0.36), (x, -0.5, 6.42), "steel_dark")
            return s
        s.box((28.6, 0.012, 0.1), (0, 1.335, 6.1), "steel", skip="xX")
        for x in xs[1:-1:2]:
            s.prism([(x - 0.03, hy + 0.05, 5.82), (x - 0.03, 1.33, 5.86), (x - 0.03, 1.33, 5.92), (x - 0.03, hy + 0.05, 5.94)],
                    (0.06, 0, 0), "steel")
        # Signal rail, conduits and one junction box with cable loop per lane.
        for z in (5.98, 6.62):
            s.box((28.6, 0.06, 0.07), (0, -hy - 0.12, z), "steel_dark")
        for y, r in ((-0.1, 0.05), (0.05, 0.035), (0.17, 0.035)):
            s.tube([(-14.6, y, 5.80 + r), (14.7, y, 5.80 + r)], r, "steel_dark", 5)
        for x in lanes:
            s.box((0.3, 0.14, 0.36), (x, -0.55, 6.40), "steel_dark")
            s.tube([(x + 0.05, -0.55, 6.24), (x + 0.16, -0.60, 6.06), (x + 0.36, -0.52, 5.94), (x + 0.42, -0.3, 5.88)],
                   0.014, "rubber", 4)
        for x in (-11.1, -3.7, 3.7, 11.1):
            s.box((0.05, 0.05, 0.42), (x, -hy, 6.99), "steel", skip="zZ")
            s.box((0.36, 0.09, 0.26), (x, -hy - 0.05, 7.27), "trailer", 0.02, rot=turn(14, "X").to_3x3())
        for x in (-7.4, 7.4):
            camera_pod(s, (x, -hy, 7.12))
            s.box((0.05, 0.05, 0.26), (x, -hy, 6.92), "steel", skip="zZ")
        s.tube([(14.7, 0.17, 5.83), (14.78, 0.44, 5.7), (14.82, 0.44, 0.6)], 0.035, "steel_dark", 5)
        s.box((0.7, 0.45, 1.25), (15.0, 0.98, 1.12), "trailer", 0.03)
        s.box((0.78, 0.53, 0.05), (15.0, 0.98, 1.77), "steel")
        for x in (14.72, 15.12):
            s.tube([(x, 0.62, 2.4), (x, 0.62, 7.1)], 0.02, "steel", 4)
        for z in spread(2.5, 6.9, 14):
            s.box((0.4, 0.025, 0.025), (14.92, 0.62, z), "steel", skip="xX")
        for z in (2.9, 4.6, 6.3):
            for x in (14.76, 15.08):
                s.box((0.03, 0.32, 0.05), (x, 0.48, z), "steel", skip="yY")
        return s

    return finish("gantry_smart", make, lod1=True)


def gantry_cantilever():
    def make(lod):
        s = Shape()
        hy, z0, z1 = 0.62, 5.885, 7.515
        box_truss(s, -8.9, -0.5, 5, hy, z0, z1, lod, 0.085, 0.045)
        s.tube([(0, 0, 0.4), (0, 0, 8.0)], [0.32, 0.27], "steel", 8 if lod else 16)
        footing(s, (0, 0, 0), 0.32, lod, 12, rise=0.45)
        for z in (z0, z1):
            # Chord-to-post connection: ring stiffeners, a flange beam and knife plates.
            s.box((0.24, 1.6, 0.30), (-0.42, 0, z), "steel", 0 if lod else 0.02)
            if lod:
                continue
            for dz in (-0.13, 0.13):
                s.lathe([(0.40, z + dz - 0.015), (0.40, z + dz + 0.015)], "steel", sides=12, smooth=0)
            for y in (-hy, hy):
                for x in (-0.59, -0.54):
                    s.lathe([(0.17, -0.018), (0.17, 0.018)], "steel", (x, y, z), 8, 0, turn(90, "Y").to_3x3())
        s.tube([(-8.95, -hy, z0), (-8.95, hy, z0), (-8.95, hy, z1), (-8.95, -hy, z1)], 0.05, "steel", 4, closed=True)
        if lod:
            return s
        s.lathe([(0.30, 7.98), (0.30, 8.02), (0.14, 8.10)], "steel", sides=14)
        hand_hole(s, (0, -0.32, 1.15), "steel_dark")
        grating(s, -8.7, -0.6, 0.0, 0.42, 6.0, lod, 1.68)
        s.tube([(-8.6, 0.74, 6.02), (-0.7, 0.74, 6.02), (-0.36, 0.34, 5.8), (-0.22, 0.30, 5.5), (-0.24, 0.32, 0.6)],
               0.03, "steel_dark", 5)
        for z in (1.4, 2.8, 4.2, 5.4):
            s.lathe([(0.345, z), (0.345, z + 0.04)], "steel_dark", (0, 0, 0), 10)
        s.box((0.36, 0.16, 0.46), (-3.2, 0.76, 6.4), "steel", 0.02)
        s.box((0.4, 0.22, 0.6), (0.02, 0.44, 1.5), "trailer", 0.025)
        return s

    return finish("gantry_cantilever", make, lod1=True)


def sign_large():
    lamps_x = (-2.1, 0.0, 2.1)

    def make(_):
        s = Shape()
        w, h = 3.2, 3.2
        s.quad([(-w, -0.045, 0), (w, -0.045, 0), (w, -0.045, h), (-w, -0.045, h)], "sign_face")
        # Extruded aluminium planks: the flanges make the ribbed back seen from the opposite lanes.
        s.box((2 * w, 0.045, h), (0, -0.0215, h / 2), "steel", skip="y")
        for z in spread(0.0, h, 9)[1:-1]:
            s.box((2 * w - 0.02, 0.05, 0.05), (0, 0.025, z), "steel", skip="yxX")
        for z in (0.02, h - 0.02):
            s.box((2 * w, 0.05, 0.04), (0, 0.025, z), "steel", skip="y")
        for x in (-2.55, -0.85, 0.85, 2.55):
            s.box((0.012, 0.13, h - 0.1), (x, 0.115, h / 2), "steel")
            for y in (0.055, 0.18):
                s.box((0.11, 0.014, h - 0.1), (x, y, h / 2), "steel")
            for z in (0.45, 1.6, 2.75):
                s.box((0.19, 0.03, 0.1), (x, 0.07, z), "steel_dark", skip="y")
        # Walkway light bar carried on arms below the panel.
        s.box((5.6, 0.06, 0.06), (0, -1.05, -0.17), "steel")
        for x in (-2.55, 0.0, 2.55):
            s.bar((x, 0.14, 0.12), (x, -1.08, -0.17), 0.05, 0.07, "steel", caps=True)
        tilt = turn(-32, "X").to_3x3()
        for x in lamps_x:
            s.box((0.72, 0.17, 0.12), (x, -1.06, -0.09), "steel_dark", 0.025, rot=tilt)
            s.box((0.62, 0.11, 0.02), V((x, -1.06, -0.09)) + tilt @ V((0, 0, 0.066)), "lamp_led", skip="z", rot=tilt)
        s.tube([(2.6, 0.16, 1.7), (2.62, 0.05, 0.05), (2.62, -0.5, -0.1), (2.62, -1.0, -0.17)], 0.016, "rubber", 4)
        return s

    aim = V((0, 0.53, 0.85))
    return finish("sign_large", make, [("sign", (0, -0.05, 1.6), 6.4, BACK)]
                  + [("led", V((x, -1.02, -0.02)), 0.6, aim) for x in lamps_x])


def sign_post():
    def make(_):
        s = Shape()
        z0, z1, w = 2.2, 4.0, 0.9
        s.quad([(-w, -0.03, z0), (w, -0.03, z0), (w, -0.03, z1), (-w, -0.03, z1)], "sign_face")
        s.box((2 * w, 0.03, z1 - z0), (0, -0.0145, (z0 + z1) / 2), "steel", skip="y")
        for z in (2.5, 3.1, 3.7):
            s.box((1.7, 0.05, 0.06), (0, 0.025, z), "steel", skip="y")
        for x in (-0.58, 0.58):
            # I-section breakaway posts on slip bases.
            s.box((0.012, 0.11, 3.45), (x, 0.115, 2.12), "steel", skip="z")
            for y in (0.055, 0.17):
                s.box((0.1, 0.014, 3.45), (x, y, 2.12), "steel", skip="z")
            for z in (0.36, 0.40):
                s.box((0.2, 0.24, 0.03), (x, 0.112, z), "steel")
            s.box((0.12, 0.14, 0.26), (x, 0.112, 0.22), "steel_dark", skip="zZ")
            s.lathe([(0.24, 0.0), (0.24, 0.07), (0.21, 0.1)], "concrete", (x, 0.112, 0), 10, caps=(False, True))
            s.studs([(x + a * 0.07, 0.112 + b * 0.09, 0.41) for a in (-1, 1) for b in (-1, 1)], r=0.014, h=0.035)
            for z in (2.5, 3.1, 3.7):
                s.box((0.17, 0.02, 0.05), (x, 0.052, z), "steel_dark")
                s.studs([(x, -0.045, z - 0.012)], r=0.012, h=0.024)
        return s

    return finish("sign_post", make)


def sign_diamond():
    def make(_):
        s = Shape()
        r, cz = 1.5 / math.sqrt(2), 3.25
        corner = lambda y, k=1.0: [(0, y, cz - r * k), (r * k, y, cz), (0, y, cz + r * k), (-r * k, y, cz)]
        s.quad(corner(-0.03), "sign_face")
        s.loft([corner(-0.029), corner(0.0)], "steel", caps=(False, True))
        for z, half in ((cz - 0.45, 0.5), (cz + 0.45, 0.5)):
            s.box((2 * half, 0.04, 0.06), (0, 0.02, z), "steel", skip="y")
            s.box((0.14, 0.03, 0.09), (0, 0.055, z), "steel_dark")
            s.studs([(0, -0.042, z - 0.012)], r=0.013, h=0.026)
        # Perforated square tube in an anchor sleeve; punched holes read as dark dashes.
        s.box((0.075, 0.075, 4.0), (0, 0.075, 2.0), "steel", skip="z")
        s.box((0.095, 0.095, 0.45), (0, 0.075, 0.225), "steel", skip="z")
        s.studs([(0.06, 0.075, 0.32)], "steel_dark", 0.014, 0.03)
        for z in spread(0.6, 2.0, 11):
            s.sheet([(-0.014, 0.0355, z - 0.018), (0.014, 0.0355, z - 0.018), (0.014, 0.0355, z + 0.018),
                     (-0.014, 0.0355, z + 0.018)], "trim", False)
        s.lathe([(0.2, 0.0), (0.2, 0.05), (0.17, 0.08)], "concrete", (0, 0.075, 0), 10, caps=(False, True))
        return s

    return finish("sign_diamond", make)


def signal_head():
    def make(_):
        s = Shape()
        w, h, c = 0.6, 1.2, 0.09
        outline = [(-w + c, 0), (w - c, 0), (w, c), (w, h - c), (w - c, h), (-w + c, h), (-w, h - c), (-w, c)]
        ring = lambda y, k=1.0: [(x * k, y, h / 2 + (z - h / 2) * k) for x, z in outline]
        s.loft([ring(-0.10), ring(0.09), ring(0.12, 0.94)], "paint_dark", caps=(False, True))
        s.loft([ring(-0.10), ring(-0.115, 0.985), ring(-0.115, 0.90), ring(-0.095, 0.89)], "trim", caps=(False, False))
        q = 0.535
        s.quad([(-q, -0.098, h / 2 - q), (q, -0.098, h / 2 - q), (q, -0.098, h / 2 + q), (-q, -0.098, h / 2 + q)], "signal_face")
        # Sun visor: a tapered shell round the top and upper sides.
        hood = [(-w, 0.42), (-w, h - c), (-w + c, h), (w - c, h), (w, h - c), (w, 0.42)]
        depth = [0.13, 0.40, 0.46, 0.46, 0.40, 0.13]
        for (a, b), da, db in zip(zip(hood, hood[1:]), depth, depth[1:]):
            s.sheet([(a[0], -0.10, a[1]), (b[0], -0.10, b[1]), (b[0], -0.10 - db, b[1]), (a[0], -0.10 - da, a[1])], "trim")
        for x in spread(-0.42, 0.42, 9):
            s.box((0.018, 0.05, 0.62), (x, 0.135, 0.56), "paint_dark", skip="y")
        for x in (-0.34, 0.34):
            s.box((0.07, 0.10, 0.09), (x, 0.03, h + 0.04), "steel", skip="z")
            s.box((0.05, 0.32, 0.05), (x, 0.16, h + 0.09), "steel")
        for z in (0.22, 0.98):
            s.box((0.04, 0.05, 0.14), (-w - 0.018, 0.02, z), "steel_dark")
            s.box((0.05, 0.04, 0.07), (w + 0.02, -0.02, z), "steel")
        s.tube([(0.0, 0.10, 1.12), (0.0, 0.20, 1.17), (0.0, 0.24, 1.30)], 0.028, "rubber", 6)
        return s

    return finish("signal_head", make, [("signal", (0, -0.11, 0.6), 1.05, BACK)])


# Lamps

def lamp_highmast():
    ring_r, lamp_z = 1.12, 28.55
    heads = [(ring_r * math.cos(math.radians(a)), ring_r * math.sin(math.radians(a)), a) for a in spread(22.5, 337.5, 8)]
    spots = [flood(Shape(), (x, y, lamp_z), a, 28, 1) for x, y, a in heads]

    def make(lod):
        s = Shape()
        n = 6 if lod else 12
        # Telescoped shaft: each section slips over the one below.
        joints = [(0.42, 0.355, 0.325), (9.4, 0.340, 0.262), (18.9, 0.277, 0.185), (28.9, 0.185, 0.185)]
        for (z, r, _), (z1, _, _) in zip(joints, joints[1:]):
            taper = r - (z1 - z) * 0.0085
            s.tube([(0, 0, z), (0, 0, z1 + 0.35)], [r, taper], "steel", n, smooth=70)
        footing(s, (0, 0, 0), 0.355, lod, 12, rise=0.4)
        s.tube([(ring_r * 0.86 * math.cos(t), ring_r * 0.86 * math.sin(t), lamp_z + 0.42)
                for t in spread(0, 2 * math.pi, (8 if lod else 16) + 1)[:-1]], 0.05, "steel", 3 if lod else 5, closed=True)
        for x, y, a in heads:
            flood(s, (x, y, lamp_z), a, 28, lod)
        for a in (45, 135, 225, 315) if lod else spread(0, 315, 8):
            c, q = math.cos(math.radians(a)), math.sin(math.radians(a))
            s.bar((c * 0.18, q * 0.18, lamp_z + 0.42), (c * 0.95, q * 0.95, lamp_z + 0.42), 0.05, 0.07, "steel")
        s.lathe([(0.34, 29.25), (0.36, 29.35), (0.30, 29.55), (0.10, 29.72)], "steel", sides=n)
        s.tube([(0, 0, 29.6), (0, 0, 30.0)], [0.02, 0.008], "steel", 4, caps=True)
        if lod:
            return s
        for x, y, a in heads:
            c, q = math.cos(math.radians(a)), math.sin(math.radians(a))
            s.box((0.24, 0.2, 0.17), (c * 0.86, q * 0.86, lamp_z + 0.56), "steel_dark", 0.02, rot=turn(a).to_3x3())
        for a in (90, 210, 330):
            c, q = math.cos(math.radians(a)), math.sin(math.radians(a))
            s.tube([(c * 0.3, q * 0.3, 29.4), (c * 0.62, q * 0.62, 29.2), (c * 0.62, q * 0.62, lamp_z + 0.45)], 0.016,
                   "steel_dark", 4)
            s.bar((c * 0.2, q * 0.2, 29.3), (c * 0.72, q * 0.72, 29.24), 0.06, 0.12, "steel", caps=True)
        s.lathe([(0.30, lamp_z + 0.30), (0.30, lamp_z + 0.54)], "steel_dark", sides=10)
        s.box((0.3, 0.05, 0.75), (0, -0.345, 1.35), "steel_dark", 0.02)
        s.tube([(0.0, 0.33, 0.9), (0.0, 0.35, 2.2)], 0.03, "steel_dark", 5)
        return s

    return finish("lamp_highmast", make, [("sodium", p, 0.55, axis) for p, axis in spots], lod1=True)


def lamp_twin():
    tip = 3.5

    def led_head(s, side, lod):
        """Flat LED roadway luminaire with cooling fins and a bezelled lens panel."""
        at = lambda t, y, z: V((side * (tip - 0.86 + t), y, 13.80 + z + t * 0.05))
        body = [(0.0, 0.05, 0.045, -0.045), (0.14, 0.06, 0.05, -0.045), (0.24, 0.165, 0.05, -0.05),
                (0.80, 0.175, 0.03, -0.05), (0.86, 0.13, 0.005, -0.045)]
        section = [(-1, -0.4), (-0.86, 1), (0.86, 1), (1, -0.4), (0.9, -1), (-0.9, -1)]
        s.loft([[at(t, y * w, z * (up if z > 0 else -low)) for y, z in section] for t, w, up, low in body[:: 2 if lod else 1]],
               "steel", 40)
        lens = [[at(t, y * k, z) for t, y in ((0.32, -0.13), (0.78, -0.13), (0.78, 0.13), (0.32, 0.13))]
                for k, z in ((1.0, -0.045), (0.88, -0.10))]
        s.loft(lens, "lamp_led", caps=(False, True))
        if not lod:
            for y in (-0.10, -0.05, 0.0, 0.05, 0.10):
                s.sheet([at(0.30, y, 0.04), at(0.74, y, 0.03), at(0.70, y, 0.075), at(0.34, y, 0.085)], "steel")
            s.lathe([(0.032, 0.04), (0.032, 0.12), (0.022, 0.135)], "steel_dark", at(0.17, 0, 0), 6)
        return at(0.55, 0, -0.10)

    lens = [led_head(Shape(), side, 1) for side in (-1, 1)]

    def make(lod):
        s = Shape()
        # The pole stands on a pedestal that carries the median barrier's shape through.
        flare = [(-0.31, 0), (0.31, 0), (0.31, 0.12), (0.27, 1.02), (0.22, 1.07), (-0.22, 1.07), (-0.27, 1.02), (-0.31, 0.12)]
        s.sweep(flare, -0.55, 0.55, "concrete", caps=(True, True))
        s.tube([(0, 0, 1.12), (0, 0, 13.3)], [0.125, 0.07], "steel", 6 if lod else 12, smooth=70)
        s.lathe([(0.075, 13.28), (0.085, 13.36), (0.03, 13.44)], "steel", sides=6 if lod else 10)
        for side in (-1, 1):
            curve = [(0.05, 12.55), (0.42, 13.05), (1.0, 13.46), (1.75, 13.70), (tip - 0.80, 13.80)]
            s.tube([(side * x, 0, z) for x, z in (curve[::2] if lod else curve)], [0.05, 0.04, 0.034][:3] if lod else
                   [0.052, 0.048, 0.044, 0.04, 0.036], "steel", 4 if lod else 8)
            led_head(s, side, lod)
            if not lod:
                s.tube([(side * 0.05, 0, 13.12), (side * 1.02, 0, 13.42)], 0.022, "steel", 5)
                s.box((0.05, 0.13, 0.30), (side * 0.085, 0, 12.55), "steel", 0.01)
        if lod:
            return s
        s.box((0.42, 0.42, 0.05), (0, 0, 1.115), "steel", 0.01)
        s.studs([(a * 0.16, b * 0.16, 1.13) for a in (-1, 1) for b in (-1, 1)], h=0.10)
        s.lathe([(0.17, 1.14), (0.165, 1.24), (0.128, 1.30)], "steel", sides=12, caps=(False, True))
        hand_hole(s, (0, -0.125, 1.85), "steel_dark")
        for z in (12.36, 12.74):
            s.lathe([(0.098, z), (0.098, z + 0.05)], "steel", sides=10)
        return s

    return finish("lamp_twin", make, [("led", p, 0.5, DOWN) for p in lens], lod1=True)


def lamp_arm():
    lens = cobra(Shape(), (-4.0, 0, 12.86), -1, "lamp_sodium", 1)

    def make(lod):
        s = Shape()
        footing(s, (0, 0, 0), 0.15, lod, 0, rise=0.12)
        # Frangible transformer base.
        sq = lambda z, r: [(a * r, b * r, z) for a, b in ((-1, -0.75), (-0.75, -1), (0.75, -1), (1, -0.75), (1, 0.75),
                                                         (0.75, 1), (-0.75, 1), (-1, 0.75))]
        s.loft([sq(0.12, 0.21), sq(0.17, 0.21), sq(0.20, 0.19), sq(0.58, 0.155), sq(0.62, 0.17), sq(0.66, 0.17)]
               if not lod else [sq(0.12, 0.21), sq(0.66, 0.16)], "steel")
        s.tube([(0, 0, 0.64), (0, 0, 12.95)], [0.115, 0.066], "steel", 6 if lod else 12, smooth=70)
        s.lathe([(0.07, 12.93), (0.075, 12.98), (0.03, 13.0)], "steel", sides=6 if lod else 10)
        upper = [(-0.04, 12.2), (-0.5, 12.52), (-1.3, 12.74), (-2.3, 12.84), (-3.22, 12.86)]
        s.tube([(x, 0, z) for x, z in (upper[::2] if lod else upper)], 0.036, "steel", 4 if lod else 8)
        lower = [(-0.04, 11.45), (-0.55, 12.0), (-1.35, 12.42), (-2.3, 12.78)]
        s.tube([(x, 0, z) for x, z in (lower[::3] if lod else lower)], 0.03, "steel", 3 if lod else 6)
        cobra(s, (-4.0, 0, 12.86), -1, "lamp_sodium", lod)
        if lod:
            return s
        for (a, b), (c, d) in (((-0.52, 11.97), (-0.5, 12.52)), ((-0.5, 12.52), (-1.3, 12.40)), ((-1.32, 12.42), (-1.3, 12.74))):
            s.tube([(a, 0, b), (c, 0, d)], 0.02, "steel", 5)
        for z in (11.45, 12.2):
            for dz in (-0.07, 0.05):
                s.lathe([(0.092, z + dz), (0.092, z + dz + 0.035)], "steel", sides=10)
            s.box((0.05, 0.13, 0.20), (-0.085, 0, z), "steel", 0.01)
        s.box((0.2, 0.02, 0.24), (0, -0.178, 0.38), "steel_dark", 0.008, rot=turn(5, "X").to_3x3())
        s.studs([(a * 0.18, b * 0.18, 0.12) for a in (-1, 1) for b in (-1, 1)], "steel_dark", 0.02, 0.1)
        hand_hole(s, (0, -0.116, 1.3), "steel_dark")
        s.box((0.16, 0.02, 0.22), (0, -0.118, 2.3), "hazard_white")
        return s

    return finish("lamp_arm", make, [("sodium", lens, 0.5, DOWN)], lod1=True)


def lamp_trench():
    pole_x = -0.34
    lens = cobra(Shape(), (-2.5, 0, 8.88), -1, "lamp_sodium", 1)

    def make(_):
        s = Shape()
        s.tube([(pole_x, 0, 5.15), (pole_x, 0, 8.55)], [0.085, 0.065], "steel", 12, caps=True)
        # Two wall brackets: anchor plate, gusseted arm and split clamp.
        for z in (5.55, 6.85):
            s.box((0.035, 0.36, 0.44), (-0.0175, 0, z), "steel", 0.008)
            for y in (-0.12, 0.12):
                for dz in (-0.15, 0.15):
                    s.lathe([(0.026, 0), (0.026, 0.035)], "steel_dark", (-0.035, y, z + dz), 6, 0, turn(-90, "Y").to_3x3())
            for y in (-0.05, 0.05):
                s.prism([(-0.03, y - 0.008, z - 0.19), (-0.03, y - 0.008, z + 0.12), (pole_x, y - 0.008, z + 0.08),
                         (pole_x, y - 0.008, z - 0.05)], (0, 0.016, 0), "steel")
            for dz in (-0.06, 0.05):
                s.lathe([(0.11, z + dz), (0.11, z + dz + 0.05)], "steel", (pole_x, 0, 0), 10)
        curve = [(pole_x, 8.25), (pole_x - 0.16, 8.55), (pole_x - 0.55, 8.78), (-1.72, 8.88)]
        s.tube([(x, 0, z) for x, z in curve], [0.056, 0.05, 0.044, 0.038], "steel", 8)
        s.tube([(pole_x, 0, 7.72), (pole_x - 0.62, 0, 8.74)], 0.022, "steel", 5)
        s.lathe([(0.082, 8.18), (0.082, 8.30)], "steel", (pole_x, 0, 0), 10)
        cobra(s, (-2.5, 0, 8.88), -1, "lamp_sodium", 0)
        # Conduit run down the wall face to a pull box.
        s.tube([(pole_x, 0, 5.2), (pole_x, 0, 5.02), (-0.08, 0, 4.86), (-0.06, 0, 4.6), (-0.06, 0, 1.35)], 0.026,
               "steel_dark", 6)
        for z in (2.2, 3.4, 4.5):
            s.box((0.09, 0.14, 0.03), (-0.045, 0, z), "steel", skip="X")
        s.box((0.16, 0.32, 0.42), (-0.08, 0, 1.15), "steel", 0.02)
        s.box((0.02, 0.26, 0.36), (-0.17, 0, 1.15), "steel_dark", skip="X")
        s.lathe([(0.06, 0), (0.045, 0.02), (0.02, 0.03)], "steel", (pole_x, 0, 8.55), 10)
        return s

    return finish("lamp_trench", make, [("sodium", lens, 0.5, DOWN)])


# Roadside bend segments

def barrier_jersey():
    length = 10.0

    def make(_):
        s = Shape()
        half = [(0.31, 0.10), (0.185, 0.36), (0.115, 1.035), (0.085, 1.07)]
        body = half + [(-x, z) for x, z in half[::-1]]
        slim = [(x - math.copysign(0.02, x), min(z, 1.052)) for x, z in body]
        joint, gap = 5.0, 0.014
        # One loft through the precast joints, so the grooves are real and both ends share the slim joint profile.
        stations = [(0.0, slim), (gap, slim), (gap + 0.03, body), (joint - gap - 0.03, body), (joint - gap, slim),
                    (joint + gap, slim), (joint + gap + 0.03, body), (length - gap - 0.03, body), (length - gap, slim), (length, slim)]
        s.loft([[(x, y, z) for x, z in ring] for y, ring in stations], "concrete")
        # Base strip with drainage scuppers cut through at road level.
        s.box((0.36, length, 0.10), (0, length / 2, 0.05), "concrete_dark", skip="zZyY")
        for a, b in ((0.0, 1.0), (1.55, 3.45), (4.0, 6.0), (6.55, 8.45), (9.0, 10.0)):
            for side in (-1, 1):
                s.box((0.14, b - a, 0.10), (side * 0.24, (a + b) / 2, 0.05), "concrete", skip="z" + ("X" if side < 0 else "x")
                      + ("y" if a == 0 else "") + ("Y" if b == length else ""))
        # Lifting sockets on both faces.
        for y in (1.25, 3.75, 6.25, 8.75):
            for side in (-1, 1):
                n = V((side * 0.9948, 0, 0.1032))
                s.lathe([(0.05, 0.0), (0.034, 0.004)], "trim", V((side * 0.153, y, 0.68)) + n * 0.001, 8, 0,
                        (turn(side * 84.1, "Y")).to_3x3(), caps=(False, True))
        # Barrier-top reflectors, amber on the driver's side.
        for y in (2.5, 7.5):
            s.box((0.07, 0.10, 0.025), (0, y, 1.082), "trim", skip="z")
            s.box((0.095, 0.012, 0.13), (0, y, 1.155), "trim", skip="y")
            s.box((0.085, 0.006, 0.105), (0, y - 0.009, 1.157), "hazard_yellow", skip="Y")
        return s

    return finish("barrier_jersey", make, length=length)


def barrier_glare():
    length, top = 10.0, 1.4

    def make(_):
        s = Shape()
        half = [(0.31, 0.0), (0.31, 0.08), (0.135, 1.36), (0.10, top)]
        body = half + [(-x, z) for x, z in half[::-1]]
        slim = [(x - math.copysign(0.018, x), min(z, top - 0.016)) for x, z in body]
        stations = [(0.0, slim), (0.012, slim), (0.04, body), (4.96, body), (4.988, slim), (5.012, slim), (5.04, body),
                    (9.96, body), (9.988, slim), (10.0, slim)]
        s.loft([[(x, y, z) for x, z in ring] for y, ring in stations], "concrete")
        s.box((0.11, length, 0.05), (0, length / 2, top + 0.025), "steel_dark", skip="zyY")
        lean = math.radians(24)
        for i in range(16):
            # Bowed plastic blades angled to block oncoming headlights.
            y = (i + 0.5) * length / 16
            at = lambda u, z, bow: (u * math.cos(lean), y + u * math.sin(lean) + bow, z)
            for a, b in ((-0.10, 0.0), (0.0, 0.10)):
                bow = lambda u: 0.022 if u == 0 else 0.0
                crown = lambda u: 0.70 if u == 0 else 0.655
                s.sheet([at(a, top + 0.09, bow(a)), at(b, top + 0.09, bow(b)), at(b, top + crown(b), bow(b)),
                         at(a, top + crown(a), bow(a))], "steel_green")
            s.box((0.085, 0.07, 0.06), (0, y, top + 0.078), "trim", skip="z")
        for y in (0.9375, 5.9375):
            s.box((0.10, 0.006, 0.12), (0, y, top + 0.45), "hazard_yellow")
        return s

    return finish("barrier_glare", make, length=length)


def guardrail():
    length, top = 10.0, 0.79

    def make(_):
        s = Shape()
        # W-beam: the two crests point at the road, the valley bolts to the blockout.
        wave = [(0.052, 0.0), (0.030, 0.022), (0.0, 0.062), (0.0, 0.098), (0.066, 0.135), (0.066, 0.177), (0.0, 0.214),
                (0.0, 0.250), (0.030, 0.290), (0.052, 0.312)]
        z0 = top - 0.312
        ring = [(x, z0 + z) for x, z in wave] + [(x + 0.006, z0 + z) for x, z in wave[::-1]]
        s.sweep(ring, 0, length, "steel", 55)
        lap = [(x - 0.007, z0 + z) for x, z in wave]
        for y in (4.0, 8.0):
            verts = [(x, yy, z) for yy in (y - 0.16, y + 0.16) for x, z in lap]
            n = len(lap)
            s.add(verts, [(i, n + i, n + i + 1, i + 1) for i in range(n - 1)], "steel", 55)
            for dy in (-0.11, 0.11):
                for z in (0.045, 0.156, 0.267):
                    s.box((0.02, 0.028, 0.028), (0.052 if z == 0.156 else 0.006, y + dy, z0 + z), "steel_dark", skip="X")
        for y in (1, 3, 5, 7, 9):
            s.box((0.19, 0.15, 0.35), (0.168, y, top - 0.155), "trim", skip="x")
            for x in (0.268, 0.418):
                s.box((0.011, 0.10, 0.86), (x, y, 0.43), "steel", skip="z")
            s.box((0.14, 0.008, 0.86), (0.343, y, 0.43), "steel", skip="zxX")
            s.box((0.02, 0.035, 0.035), (0.058, y, z0 + 0.156), "steel_dark", skip="X")
        s.box((0.05, 0.012, 0.11), (0.03, 5, z0 + 0.156), "hazard_white")
        return s

    return finish("guardrail", make, length=length)


def wall_trench():
    length, bays, top = 12.0, 4, 7.5

    def make(_):
        s = Shape()
        face = lambda y0, y1, z0, z1, x0=0.0, x1=0.0: s.add(
            [(x0, y0, z0), (x0, y0, z1), (x1, y1, z1), (x1, y1, z0)], [(0, 1, 2, 3)], "concrete")
        lo, hi, deep, wide = 1.75, 6.55, 0.055, length / bays
        for b in range(bays):
            y = b * wide
            # Joint groove shared by neighbouring panels, then the smooth margin round the fluted field.
            groove = 0.016
            for a, c in ((y, y + groove), (y + wide - groove, y + wide)):
                s.add([(0.05, a, 0), (0.05, a, 7.2), (0.05, c, 7.2), (0.05, c, 0)], [(0, 1, 2, 3)], "concrete_dark")
            face(y + groove, y + groove, 0, 7.2, 0.05, 0.0)
            face(y + wide - groove, y + wide - groove, 0, 7.2, 0.0, 0.05)
            margin = 0.24
            face(y + groove, y + margin, 0, 7.2)
            face(y + wide - margin, y + wide - groove, 0, 7.2)
            face(y + margin, y + wide - margin, 0, lo)
            face(y + margin, y + wide - margin, hi, 7.2)
            ribs = 7
            pitch = (wide - 2 * margin) / (ribs + 1)
            for r in range(ribs + 1):
                a = y + margin + r * pitch
                pts = [(0.0, a), (deep, a + 0.035), (deep, a + pitch - 0.125), (0.0, a + pitch - 0.09), (0.0, a + pitch)]
                for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
                    if y1 - y0 > 1e-6:
                        face(y0, y1, lo, hi, x0, x1)
                for z, order in ((lo, 1), (hi, -1)):
                    s.add([(x, yy, z) for x, yy in pts[:4]], [(0, 1, 2, 3)[::order]], "concrete")
            # Weep pipe with a stain-dark bore.
            mid = y + wide / 2
            s.tube([(0.02, mid, 1.30), (-0.10, mid, 1.285)], 0.055, "steel_dark", 7)
            s.lathe([(0.046, 0), (0.044, 0.002)], "trim", (-0.092, mid, 1.286), 7, 0, turn(-90, "Y").to_3x3(), caps=(False, True))
        # Coping with a drip edge.
        s.sweep([(-0.14, 7.2), (-0.11, 7.17), (0.02, 7.17), (0.45, 7.17), (0.45, top), (-0.10, top), (-0.14, 7.46)],
                0, length, "concrete", caps=(True, True))
        # Downspout and its splash inlet.
        dy = 6.0
        s.tube([(-0.07, dy, 7.18), (-0.07, dy, 0.32), (-0.20, dy, 0.14)], 0.055, "steel_dark", 6, caps=True)
        for z in (1.1, 3.0, 4.9, 6.8):
            s.box((0.14, 0.17, 0.04), (-0.07, dy, z), "steel", skip="X")
        s.box((0.42, 0.62, 0.025), (-0.32, dy, 0.012), "steel_dark", skip="z")
        for y in spread(dy - 0.22, dy + 0.22, 5):
            s.box((0.34, 0.045, 0.012), (-0.32, y, 0.03), "trim", skip="zxX")
        # Chain-link fence frame, curled toward the road.
        posts = [1.5, 4.5, 7.5, 10.5]
        curl = curved_fence(s, lambda t, o, z: (0.22 + o, t, z), top, 9.7, -1, posts, 0)
        for o, z in (curl[1], curl[-1]):
            s.tube([(0.22 - o, 0, z), (0.22 - o, length, z)], 0.024, "steel", 4)
        for o, z in ((0.0, 7.62), (0.0, 8.35), (0.0, 8.75), (0.0, 7.98), curl[2]):
            s.box((0.012, length, 0.012), (0.22 - o, length / 2, z), "steel", skip="yY")
        return s

    return finish("wall_trench", make, length=length)


def wall_sound():
    length, top = 12.0, 5.0

    def make(_):
        s = Shape()
        rng = random.Random(90)
        s.box((0.14, length, 4.72), (0.09, length / 2, 2.36), "concrete", skip="zZ")
        # Raised ashlar courses cast into the traffic side.
        rows = [(0.42, 1.10), (1.10, 1.62), (1.62, 2.30), (2.30, 2.82), (2.82, 3.50), (3.50, 4.02), (4.02, 4.66)]
        for i in range(3):
            y0, y1 = 4.0 * i - 1.78, 4.0 * i + 1.78
            for row, (za, zb) in enumerate(rows):
                cuts = [y0] + sorted(y0 + 3.56 * (k + 0.5 * (row % 2) + rng.uniform(-0.12, 0.12)) / 3 for k in range(1, 3)) + [y1]
                for a, b in zip(cuts, cuts[1:]):
                    out = rng.uniform(0.022, 0.048)
                    # Bays straddle the segment ends, so split blocks at the seam with matching faces.
                    for c, d in ([(a, b)] if a > 0 or b < 0 else [(0.0, b), (a + length, length)]):
                        if d <= 0:
                            c, d = c + length, d + length
                        g, e = 0.012, 0.022
                        lo, hi = c if c in (0.0,) else c + g, d if d == length else d - g
                        el, eh = 0 if c == 0.0 else e, 0 if d == length else e
                        base, face = 0.02, 0.02 - out
                        ring = [(lo, za + g), (hi, za + g), (hi, zb - g), (lo, zb - g)]
                        inner = [(lo + el, za + g + e), (hi - eh, za + g + e), (hi - eh, zb - g - e), (lo + el, zb - g - e)]
                        verts = [(base, y, z) for y, z in ring] + [(face, y, z) for y, z in inner]
                        faces = [(4, 7, 6, 5), (0, 4, 5, 1), (3, 2, 6, 7)]
                        faces += [(0, 3, 7, 4)] if el else []
                        faces += [(1, 5, 6, 2)] if eh else []
                        s.add(verts, faces, "concrete")
        for y in (2, 6, 10):
            s.box((0.42, 0.40, 4.9), (0.06, y, 2.45), "concrete", 0.035, skip="z")
            s.loft([[(0.06 + a * r, y + b * r * 0.95, z) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                    for r, z in ((0.25, 4.88), (0.25, 4.95), (0.20, top))], "concrete", caps=(False, True))
        s.sweep([(-0.08, 4.70), (0.24, 4.70), (0.24, 4.82), (0.20, 4.86), (-0.04, 4.86), (-0.08, 4.82)], 0, length, "concrete", caps=(True, True))
        s.sweep([(-0.10, 0.0), (0.22, 0.0), (0.22, 0.36), (-0.06, 0.40), (-0.10, 0.36)], 0, length, "concrete_dark", caps=(True, True))
        return s

    return finish("wall_sound", make, length=length)


# Bridges

def street_lamp(s, at, side, lod, lamp="lamp_led"):
    """Small street light on a bridge parapet, arm along Y * side. Returns the lens centre."""
    x, y, z = at
    tip = y + side * 1.7
    s.tube([(x, y, z), (x, y, z + 4.6), (x, y + side * 0.25, z + 5.15), (x, y + side * 0.9, z + 5.35)],
           [0.075, 0.05, 0.045, 0.035], "steel_dark", 3 if lod else 8)
    if lod:
        s.box((0.24, 0.85, 0.08), (x, y + side * 1.27, z + 5.38), "steel_dark")
        s.box((0.17, 0.42, 0.05), (x, y + side * 1.35, z + 5.32), lamp, skip="Z")
        return V((x, y + side * 1.35, z + 5.29))
    ring = lambda yy, w, up, low: [(x + a * w, yy, z + 5.38 + (up if b > 0 else -low) * abs(b))
                                   for a, b in ((-1, 0), (-0.6, 1), (0.6, 1), (1, 0), (0.7, -1), (-0.7, -1))]
    s.loft([ring(y + side * 0.85, 0.05, 0.04, 0.04), ring(y + side * 1.1, 0.13, 0.06, 0.05), ring(tip, 0.10, 0.02, 0.04)],
           "steel_dark", 45)
    s.box((0.17, 0.42, 0.05), (x, y + side * 1.35, z + 5.32), lamp, skip="Z")
    s.lathe([(0.15, z), (0.14, z + 0.10), (0.085, z + 0.28)], "steel_dark", (x, y, 0), 8)
    return V((x, y + side * 1.35, z + 5.29))


def wall_pack(s, at, side):
    """Under-bridge luminaire on a pier cap face looking along Y * side. Returns the lens centre."""
    x, y, z = at
    s.prism([(x - 0.24, y, z - 0.14), (x - 0.24, y, z + 0.16), (x - 0.24, y + side * 0.14, z + 0.16),
             (x - 0.24, y + side * 0.24, z - 0.06)], (0.48, 0, 0), "steel_dark")
    a, b = (y + side * 0.03, z - 0.145), (y + side * 0.225, z - 0.075)
    s.prism([(x - 0.2, a[0], a[1]), (x - 0.2, a[0], a[1] + 0.06), (x - 0.2, b[0], b[1] + 0.03), (x - 0.2, b[0], b[1])],
            (0.4, 0, 0), "lamp_sodium")
    return V((x, y + side * 0.14, z - 0.13))


def bridge_lamps(z):
    """Street-light and pier-light positions shared by both street bridges."""
    return [(x, y, z) for x, y in ((-31.0, -6.8), (-9.5, 6.8), (6.0, -6.8), (21.0, 6.8))]


def overpass_steel():
    clear, seat, deck = 5.6, 5.42, 7.42
    lines = (-6.0, -3.0, 0.0, 3.0, 6.0)
    streets, packs = bridge_lamps(8.62), [(x, side * 6.55, 4.98, side) for x in (-16.0, -3.0) for side in (-1, 1)]

    def soffit(x):
        t = min(1.0, max(0.0, min(abs(x - p) for p in PIERS) - 0.5) / 6.0)
        return clear + 0.45 * (1 - (1 - t) ** 2)

    def stations(coarse):
        offsets = (-0.5, 0.5, 6.5, -6.5) if coarse else (-0.5, 0.5, 2.2, 4.2, 6.5, -2.2, -4.2, -6.5)
        xs = {SPAN[0], SPAN[1]} | {round(p + o, 2) for p in PIERS for o in offsets if SPAN[0] < p + o < SPAN[1]}
        return sorted(xs)

    marks = []

    def make(lod):
        s = Shape()
        for y in (lines[0], lines[-1]) if lod else lines:
            xs = stations(lod or y not in (lines[0], lines[-1]))
            w = 0.24
            # Bottom flange follows the haunch; the web is a plate up to the concrete.
            s.loft([[(x, y - w, soffit(x)), (x, y + w, soffit(x)), (x, y + w, soffit(x) + 0.05), (x, y - w, soffit(x) + 0.05)]
                    for x in xs], "steel_green")
            for a, b in zip(xs, xs[1:]):
                s.sheet([(a, y, soffit(a)), (b, y, soffit(b)), (b, y, deck), (a, y, deck)], "steel_green")
            if lod:
                continue
            s.box((69, 0.40, 0.04), (-7.5, y, deck - 0.02), "steel_green", skip="ZxX")
        if lod:
            s.box((69, 11.6, 0.1), (-7.5, 0, 6.6), "steel_green", skip="xXyY")
        else:
            for y, out in ((lines[0], -1), (lines[-1], 1)):
                for x in spread(SPAN[0] + 0.6, SPAN[1] - 0.6, 43):
                    lo = soffit(x) + 0.05
                    a, b, c, d = ((x, y, lo), (x, y + out * 0.17, lo), (x, y + out * 0.17, deck - 0.04), (x, y, deck - 0.04))
                    s.sheet([a, b, c, d], "steel_green")
                # Bolted field splices either side of each haunch.
                for x in (-42.0 + 12.2, -22.3, 3.7, 16.3):
                    s.box((0.62, 0.05, 1.12), (x, y + out * 0.02, 6.74), "steel_green", skip="zxX")
                    for dx in (-0.22, -0.08, 0.08, 0.22):
                        s.box((0.035, 0.014, 0.95), (x + dx, y + out * 0.05, 6.74), "steel_green", skip="zZ")
            for x in (*PIERS, -41.6, -31.4, -26.2, -21.0, -9.5, 2.0, 7.2, 12.4, 17.6, 26.6):
                for a, b in zip(lines, lines[1:]):
                    lo = soffit(x) + 0.22
                    s.tube([(x, a, lo), (x, b, deck - 0.22)], 0.05, "steel_green", 3)
                    s.tube([(x, b, lo), (x, a, deck - 0.22)], 0.05, "steel_green", 3)
                    s.tube([(x, a, lo), (x, b, lo)], 0.05, "steel_green", 3)
        # Deck: slab with haunched overhang, curb, sidewalk and parapets, in one section along X.
        half = [(7.0, 7.62), (7.0, 8.55), (6.72, 8.55), (6.66, 7.86), (5.1, 7.84), (5.1, 7.68)]
        section = [(-y, z) for y, z in half] + [(y, z) for y, z in half[::-1]] + [(6.35, deck), (-6.35, deck)]
        s.loft([[(x, y, z) for y, z in section] for x in SPAN], "concrete")
        s.box((69, 10.2, 0.012), (-7.5, 0, 7.688), "roof", skip="zxXyY")
        if not lod:
            # Cast reveal and control joints on the parapet faces.
            for side in (-1, 1):
                for x in spread(-39.0, 24.0, 15):
                    s.box((0.03, 0.006, 0.93), (x, side * 7.0, 8.085), "concrete_dark", skip="zZxX" + ("Y" if side < 0 else "y"))
                s.box((69, 0.05, 0.05), (-7.5, side * 7.015, 7.90), "concrete", skip="xX" + ("Y" if side < 0 else "y"))
        # Piers: three columns, tapered cap, crash wall.
        for p in PIERS:
            cap = [(-6.75, 4.92), (-5.3, 4.28), (5.3, 4.28), (6.75, 4.92), (6.75, seat), (-6.75, seat)]
            s.loft([[(p - 0.62, y, z) for y, z in cap], [(p + 0.62, y, z) for y, z in cap]], "concrete")
            for y in (-4.7, 0.0, 4.7):
                s.lathe([(0.48, 1.0), (0.48, 4.3)], "concrete", (p, y, 0), 4 if lod else 12, caps=(False, False))
            wall = [(-0.72, 0.0), (0.72, 0.0), (0.72, 0.25), (0.60, 0.95), (0.55, 1.02), (-0.55, 1.02), (-0.60, 0.95), (-0.72, 0.25)]
            if lod:
                wall = [(-0.72, 0.0), (0.72, 0.0), (0.58, 1.02), (-0.58, 1.02)]
            s.loft([[(p + x, y, z) for x, z in wall] for y in (-6.0, 6.0)], "concrete_dark")
            if lod:
                continue
            for y in lines:
                s.box((0.42, 0.42, 0.14), (p, y, seat + 0.07), "trim", skip="zZ")
                s.box((0.56, 0.52, 0.04), (p, y, seat + 0.16), "steel_rust")
            # Scupper drop from the deck down the pier end.
            s.tube([(p + 0.38, y, z) for y, z in ((-6.45, 7.4), (-6.45, 5.80), (-6.84, 5.45), (-6.84, 4.92), (-5.36, 4.20), (-5.08, 3.95), (-5.08, 0.9))],
                   0.065, "steel", 6)
        marks[:] = [("led", street_lamp(s, at, 1 if at[1] < 0 else -1, lod), 0.35, DOWN) for at in streets]
        if lod:
            for y in (-6.86, 6.86):
                s.tube([(SPAN[0], y, 10.6), (SPAN[1], y, 10.6)], 0.05, "steel", 3)
                for x in spread(-40.5, 25.5, 5):
                    s.tube([(x, y, 8.5), (x, y, 10.6)], 0.04, "steel", 3)
        for x, y, z, side in packs:
            if lod:
                s.box((0.4, 0.2, 0.08), (x, y - side * 0.45, z - 0.8), "lamp_sodium", skip="Z")
            marks.append(("sodium", wall_pack(s, (x, side * 5.55, z - 0.42), side) if not lod else V((x, y, z)), 0.4, DOWN))
        if lod:
            return s
        # Utility ducts slung between girders, curved safety fence above the parapets.
        for y, r in ((-1.7, 0.16), (-1.3, 0.10), (4.3, 0.13)):
            s.tube([(SPAN[0], y, 6.85), (SPAN[1], y, 6.85)], r, "steel_dark", 6)
        for y, inward in ((-6.86, 1), (6.86, -1)):
            curl = curved_fence(s, lambda t, o, z, y=y: (t, y + o, z), 8.55, 10.9, inward, spread(-40.5, 25.5, 16), 0)
            for o, z in (curl[1], curl[-1], (0.0, 8.68)):
                s.tube([(SPAN[0], y + inward * o, z), (SPAN[1], y + inward * o, z)], 0.026, "steel", 4)
            for o, z in ((0.0, 9.1), (0.0, 9.6), (0.0, 10.0)):
                s.box((69, 0.012, 0.012), (-7.5, y, z), "steel", skip="xX")
        return s

    low, high = make(1), make(0)
    return finish("overpass_steel", lambda lod: (high, low)[lod], marks, lod1=True)


def overpass_concrete():
    clear = 5.6
    streets = bridge_lamps(8.56)
    marks = []

    def soffit(x):
        t = min(1.0, max(0.0, min(abs(x - p) for p in PIERS) - 0.9) / 8.0)
        return clear + 0.62 * math.sin(t * math.pi / 2) ** 2

    def section(x, inset=0.0, coarse=False):
        """Box girder with sloped webs, thin wings and a stepped fascia, seen along X."""
        z, i = soffit(x), inset
        half = [(3.35 - i, z + i), (4.25 - i, 6.95), (6.2, 7.32 + i), (7.0 - i, 7.42 + i), (7.0 - i, 8.0), (6.88 - i, 8.06),
                (6.88 - i, 8.5 - i), (6.6, 8.5 - i), (6.52, 7.72)]
        if coarse:
            half = [half[0], half[1], half[3], half[6], half[8]]
        return [(x, y, z) for y, z in half] + [(x, -y, z) for y, z in half[::-1]]

    def make(lod):
        s = Shape()
        # Precast segments 3 m long with open match-cast joints; the sealed gap shows as a fine shadow line.
        rings = []
        if lod:
            rings = [section(x, coarse=True) for x in sorted({*SPAN, *(p + o for p in PIERS for o in (-0.9, 0.9)), -26.2, -9.5, 10.0})]
        else:
            for i in range(24):
                x = SPAN[0] + 3.0 * i
                if i:
                    rings += [section(x - 0.05), section(x, 0.03)] if i < 23 else [section(x)]
                if i < 23:
                    rings.append(section(x + (0.05 if i else 0.0)))
        s.loft(rings, "concrete")
        s.box((69, 13.0, 0.012), (-7.5, 0, 7.728), "roof", skip="zxXyY")
        for p in PIERS:
            # Hammerhead: an oval shaft that flares into the cap.
            oval = [(1, -0.62), (1, 0.62), (0.62, 1), (-0.62, 1), (-1, 0.62), (-1, -0.62), (-0.62, -1), (0.62, -1)]
            flare = [(0, 0.70, 1.55), (3.0, 0.70, 1.55), (3.7, 0.72, 1.85), (4.3, 0.74, 2.6), (4.75, 0.75, 3.45), (5.34, 0.75, 3.55)]
            if lod:
                flare = [flare[0], flare[2], flare[4], flare[5]]
            s.loft([[(p + a * w, b * d, z) for a, b in oval] for z, w, d in flare], "concrete", 30)
            for y in (-2.5, 2.5):
                s.box((0.85, 0.85, 0.26), (p, y, 5.47), "concrete" if lod else "trim", skip="zZ")
                if not lod:
                    s.box((1.0, 1.0, 0.05), (p, y, 5.365), "concrete", skip="z")
                    s.box((0.98, 0.98, 0.04), (p, y, 5.58), "steel_rust", skip="Z")
            if lod:
                continue
            for side in (-1, 1):
                # Recessed reveal lines on the shaft faces and a crash-worthy plinth.
                for dy in (-0.7, 0.0, 0.7):
                    s.box((0.012, 0.05, 2.0), (p + side * 0.703, dy, 2.2), "concrete_dark", skip="zZ")
            s.loft([[(p + a * w, b * d, z) for a, b in oval] for z, w, d in
                    ((0, 0.92, 1.78), (0.32, 0.92, 1.78), (0.92, 0.80, 1.66), (1.0, 0.72, 1.58))], "concrete_dark")
        marks[:] = [("led", street_lamp(s, (x, math.copysign(6.74, y), z - 0.06), 1 if y < 0 else -1, lod), 0.35, DOWN)
                    for x, y, z in streets]
        for p in PIERS[1:3]:
            for side in (-1, 1):
                if lod:
                    s.box((0.4, 0.2, 0.08), (p, side * 3.6, 4.98), "lamp_sodium", skip="Z")
                marks.append(("sodium", wall_pack(s, (p, side * 3.52, 5.14), side) if not lod else V(), 0.4, DOWN))
        for y in (-6.74, 6.74):
            # Twin-rail bridge railing on cast posts.
            posts = () if lod else spread(-41.0, 26.0, 35)
            for z, r in ((8.98, 0.06), (8.74, 0.04)):
                s.tube([(SPAN[0], y, z), (SPAN[1], y, z)], r, "steel", 3 if lod else 6)
            for x in posts:
                s.box((0.05, 0.13, 0.5), (x, y, 8.74), "steel", skip="zZ")
        if lod:
            return s
        for y in (-7.0, 7.0):
            out = math.copysign(1, y)
            s.tube([(SPAN[0], y + out * 0.05, 7.9), (SPAN[1], y + out * 0.05, 7.9)], 0.04, "steel_dark", 5)
            for x in spread(-40.5, 25.5, 23):
                s.box((0.05, 0.10, 0.03), (x, y + out * 0.045, 7.85), "steel_dark")
        for x in (-26.25, -9.5, 10.0):
            # Soffit access hatch and a short scupper outlet.
            s.box((0.9, 0.7, 0.03), (x, 0, soffit(x) - 0.012), "steel_dark", skip="Z")
            s.tube([(x + 1.0, -5.9, 7.35), (x + 1.0, -5.9, 7.02)], 0.07, "steel_dark", 6, caps=True)
        return s

    low, high = make(1), make(0)
    return finish("overpass_concrete", lambda lod: (high, low)[lod], marks, lod1=True)


def bridge_ped():
    x0, x1, hy = -40.0, 25.0, 1.82
    panels = 20
    xs = spread(x0, x1, panels + 1)
    camber = lambda x: 5.95 + 0.55 * (1 - ((2 * x - x0 - x1) / (x1 - x0)) ** 2)
    crown = lambda x: camber(x) + 1.25 + 4.3 * (1 - ((2 * x - x0 - x1) / (x1 - x0)) ** 2)
    glow = [xs[i] for i in (2, 6, 10, 14, 18)]

    def make(lod):
        s = Shape()
        step = 2 if lod else 1
        pts = xs[::step]
        for y in (-hy, hy):
            s.tube([(x, y, camber(x)) for x in pts], 0.14, "steel", 4 if lod else 8)
            s.tube([(x, y, crown(x)) for x in pts], 0.17, "steel", 4 if lod else 8)
            for i, x in enumerate(pts):
                end = i in (0, len(pts) - 1)
                s.tube([(x, y, camber(x)), (x, y, crown(x))], 0.12 if end else 0.06, "steel", 3 if lod else 6)
                if i < len(pts) - 1:
                    n = pts[i + 1]
                    rising = i < (len(pts) - 1) / 2
                    s.tube([(x, y, crown(x) if rising else camber(x)), (n, y, camber(n) if rising else crown(n))],
                           0.036, "steel", 3 if lod else 5)
        # Deck on floor beams, following the camber.
        s.loft([[(x, -1.62, camber(x) - 0.02), (x, 1.62, camber(x) - 0.02), (x, 1.62, camber(x) + 0.14), (x, -1.62, camber(x) + 0.14)]
                for x in pts], "concrete")
        for i, x in enumerate(xs[::step]):
            if not lod:
                s.box((0.16, 2 * hy, 0.22), (x, 0, camber(x) - 0.13), "steel", skip="yY")
            if crown(x) - camber(x) > 2.9:
                s.tube([(x, -hy, crown(x)), (x, hy, crown(x))], 0.07, "steel", 3 if lod else 6)
                n = pts[i + 1]
                if not lod and crown(n) - camber(n) > 2.9:
                    q = hy if i % 2 else -hy
                    s.tube([(x, -q, crown(x)), (n, q, crown(n))], 0.045, "steel", 5)
                    for y in (-1, 1):
                        s.sheet([(x, y * hy, crown(x) - 0.55), (x, y * hy, crown(x)), (x, y * (hy - 0.55), crown(x))], "steel")
        for y in (-1.66, 1.66):
            for h, r in ((1.12, 0.032), (0.62, 0.014), (0.38, 0.014)) if not lod else ():
                s.tube([(x, y, camber(x) + 0.14 + h) for x in pts], r, "steel", 4)
            k = -1 if y > 0 else 1
            # Handrail light: a warm strip tucked under the top rail.
            for a, b in zip(pts, pts[1:]):
                s.sheet([(a, y + k * 0.02, camber(a) + 1.19), (b, y + k * 0.02, camber(b) + 1.19),
                         (b, y + k * 0.05, camber(b) + 1.22), (a, y + k * 0.05, camber(a) + 1.22)], "accent_warm")
        # End towers: elliptical shafts with a cap block, abutment landing beyond.
        for x, out in ((x0 + 0.7, -1), (x1 - 0.7, 1)):
            s.lathe([(1.0, 0), (1.0, 4.6), (1.12, 5.1), (1.12, 5.42)] if not lod else [(1.0, 0), (1.12, 5.42)], "concrete",
                    (x, 0, 0), 8 if lod else 16, squash=(0.62, 1.55))
            for y in (-hy, hy):
                s.box((0.5, 0.3, 0.42), (x, y * 0.86, 5.6), "steel_dark", skip="zZ")
            edge = SPAN[0] if out < 0 else SPAN[1]
            inner = x0 if out < 0 else x1
            s.box((abs(edge - inner), 4.0, 0.5), ((edge + inner) / 2, 0, 5.84), "concrete", 0 if lod else 0.03)
            if not lod:
                s.box((0.7, 2.4, 5.62), (edge - out * 0.40, 0, 2.81), "concrete", 0.04)
                for y in (-1.92, 1.92):
                    handrail(s, [(inner, y, 6.09), ((inner + edge) / 2, y, 6.09), (edge, y, 6.09)], 1.2, lod)
        return s

    lamps = [("warm", (x, side * 1.63, camber(x) + 1.2), 0.5, (0, side * -0.7, -0.7)) for x in glow for side in (-1, 1)]
    return finish("bridge_ped", make, lamps, lod1=True)


def toll_arch():
    half, springing, crest = 16.35, 0.9, 10.1
    ribs = (-1.55, 1.55)
    lanes = spread(-12.95, 12.95, 8)
    frame_z = 6.62

    def curve(t):
        """Superelliptic arch: upright shoulders clear the outer lanes, a flat crown carries the equipment."""
        c, q = math.cos(t), math.sin(t)
        return V((math.copysign(abs(c) ** 0.62, c) * half, 0, springing + (crest - springing) * abs(q) ** 0.72))

    def make(lod):
        s = Shape()
        n = 12 if lod else 26
        ts = [math.pi * (i / n) for i in range(n + 1)]
        line = [curve(t) for t in ts]
        normal = []
        for i in range(n + 1):
            d = (line[min(i + 1, n)] - line[max(i - 1, 0)]).normalized()
            normal.append(V((-d.z, 0, d.x)) * -1 if V((-d.z, 0, d.x)).z < 0 else V((-d.z, 0, d.x)))
        normal[0], normal[-1] = X, -X
        normal = [m if m.dot(p - V((0, 0, 3))) > 0 else -m for m, p in zip(normal, line)]
        for y in ribs:
            rings, glow = [], []
            for p, m, t in zip(line, normal, ts):
                d = 0.44 - 0.21 * abs(math.sin(t))
                w = 0.21
                rings.append([p + m * d + Y * (y - w * 0.6), p + m * d + Y * (y + w * 0.6), p + m * d * 0.5 + Y * (y + w),
                              p - m * d + Y * (y + w), p - m * d + Y * (y - w), p + m * d * 0.5 + Y * (y - w)])
                out = math.copysign(w + 0.004, y)
                glow.append((p + m * (d * 0.5 - 0.05) + Y * (y + out), p + m * (d * 0.5 - 0.11) + Y * (y + out)))
            s.loft(rings, "steel", 25)
            for (a, b), (c, d) in zip(glow, glow[1:]):
                s.sheet([a, b, d, c] if y < 0 else [a, c, d, b], "accent_cyan", False)
        for i in range(2, n - 1, 2 if lod else 3):
            s.tube([line[i] + Y * ribs[0], line[i] + Y * ribs[1]], 0.09, "steel", 4 if lod else 6)
            if not lod and i + 3 < n - 1:
                s.tube([line[i] + Y * ribs[0], line[i + 3] + Y * ribs[1]], 0.035, "steel", 4)
        for side in (-1, 1):
            x = side * (17.0 - 0.72)
            s.box((1.44, 4.4, 0.62), (x, 0, 0.31), "concrete", 0 if lod else 0.05)
            for y in ribs:
                s.box((1.24, 0.86, 0.34), (x, y, 0.76), "concrete", 0 if lod else 0.05)
                if not lod:
                    s.box((1.12, 0.66, 0.05), (x, y, 0.95), "steel")
                    s.studs([(x + a * 0.5, y + b * 0.27, 0.95) for a in (-1, 1) for b in (-1, 1)], "steel_dark", h=0.12)
        # Equipment frame hung from the ribs.
        reach = 15.55
        for y in ribs:
            s.box((2 * reach, 0.16, 0.20), (0, y, frame_z), "steel")
        if lod:
            s.box((2 * reach, 1.2, 0.08), (0, 0, frame_z), "steel_dark", skip="xX")
        for x in spread(-14.8, 14.8, 5 if lod else 17):
            s.box((0.10, 2 * ribs[1], 0.12), (x, 0, frame_z), "steel", skip="yY")
        for x in (-11.1, -5.55, 0.0, 5.55, 11.1):
            crown = curve(math.acos(abs(x / half) ** (1 / 0.62))).z
            for y in ribs:
                s.tube([(x, y, frame_z), (x, y, crown)], 0.03, "steel", 3 if lod else 5)
        for i, x in enumerate(lanes):
            # Flat antenna, tilted at the approaching windscreen, with camera and illuminator pairs.
            tilt = turn(-28, "X").to_3x3()
            s.box((0.95, 0.62, 0.09), (x, -1.75, 6.36), "trailer", rot=tilt)
            s.box((0.26, 0.05, 0.06), (x + 0.92, -1.86, 6.36), "lamp_white")
            if lod:
                continue
            s.box((0.32, 0.20, 0.14), (x + 0.92, -1.75, 6.36), "steel_dark")
            s.box((0.05, 0.05, 0.14), (x + 0.92, -1.66, 6.49), "steel_dark", skip="zZ")
            for dx in (-0.35, 0.35):
                s.box((0.04, 0.04, 0.24), (x + dx, -1.62, 6.48), "steel_dark", skip="zZ")
            camera_pod(s, (x - 0.92, -1.66, 6.36), hang=True)
            if i % 2:
                camera_pod(s, (x + 0.55, 1.64, 6.36), 1, hang=True)
                s.lathe([(0.11, 6.12), (0.14, 6.18), (0.14, 6.28), (0.05, 6.36), (0.05, 6.56)], "paint_dark", (x, 0, 0), 7)
        if lod:
            return s
        grating(s, -reach + 0.4, reach - 0.4, 0.30, 1.0, frame_z + 0.1, lod, 1.85)
        handrail(s, [(x, 1.0, frame_z + 0.15) for x in spread(-reach + 0.4, reach - 0.4, 10)], 1.07, lod)
        for y, r in ((-0.35, 0.06), (-0.2, 0.04)):
            s.tube([(-reach, y, frame_z + 0.1), (reach, y, frame_z + 0.1)], r, "steel_dark", 5)
        return s

    lamps = [("white", (x + 0.92, -1.89, 6.36), 0.26, BACK) for x in lanes]
    lamps += [("cyan", V((p.x, side * 1.78, p.z)), 0.4, (0, side, 0)) for p in (curve(math.pi * f) for f in (0.12, 0.31, 0.5, 0.69, 0.88))
              for side in (-1, 1)]
    return finish("toll_arch", make, lamps, lod1=True)


# Rail

def rails(s, centre, z, y0, y1, steps=1, base=0.155, sides=1):
    """A pair of running rails with web and polished head. `z` is the top of rail."""
    for dx in (-RAIL_AT, RAIL_AT):
        x = centre + dx
        foot = [(x - 0.07, z - base), (x + 0.07, z - base), (x + 0.02, z - base + 0.03), (x + 0.02, z - 0.045),
                (x + 0.037, z - 0.035), (x + 0.037, z), (x - 0.037, z), (x - 0.037, z - 0.035), (x - 0.02, z - 0.045),
                (x - 0.02, z - base + 0.03)]
        s.sweep(foot, y0, y1, "steel_rust", steps=steps)
        s.add([(x - 0.03, y0, z + 0.002), (x + 0.03, y0, z + 0.002), (x + 0.03, y1, z + 0.002), (x - 0.03, y1, z + 0.002)],
              [(0, 1, 2, 3)], "chrome")


def third_rail(s, x, z, y0, y1, out, stands):
    """Contact rail on insulators under a bracketed cover board."""
    s.sweep([(x - 0.035, z - 0.02), (x + 0.035, z - 0.02), (x + 0.035, z + 0.09), (x - 0.035, z + 0.09)], y0, y1, "steel")
    o = out
    s.sweep([(x - 0.10 * o, z + 0.20), (x + 0.15 * o, z + 0.20), (x + 0.15 * o, z - 0.02), (x + 0.18 * o, z - 0.02),
             (x + 0.18 * o, z + 0.235), (x - 0.10 * o, z + 0.235)], y0, y1, "trailer")
    for y in stands:
        s.box((0.10, 0.10, 0.17), (x, y, z - 0.10), "brick", skip="zZ")
        s.box((0.025, 0.06, 0.40), (x + 0.20 * o, y, z), "steel_dark", skip="z")


def rail_viaduct():
    length, mid = 24.0, 12.0

    def make(_):
        s = Shape()
        half = [(1.55, 5.88), (2.3, 6.88), (4.05, 7.16), (4.22, 7.20), (4.22, 7.34), (4.3, 7.38), (4.3, 8.34), (4.06, 8.34), (4.04, 7.5)]
        ring = half + [(-x, z) for x, z in half[::-1]]
        s.sweep(ring, 0, length, "concrete", steps=2, caps=(True, True))
        # Cyan edge line in the fascia reveal, on both sides.
        for side in (-1, 1):
            for a, b in ((0.0, mid), (mid, length)):
                corner = [(side * 4.226, a, 7.245), (side * 4.226, b, 7.245), (side * 4.226, b, 7.295), (side * 4.226, a, 7.295)]
                s.sheet(corner if side > 0 else corner[::-1], "accent_cyan", False)
            for y in (3.0, 9.0, 15.0, 21.0):
                s.box((0.05, 0.05, 0.42), (side * 4.18, y, 8.54), "steel", skip="zZ")
            s.box((0.055, length, 0.055), (side * 4.18, length / 2, 8.76), "steel", skip="yY")
            s.box((0.025, length, 0.025), (side * 4.18, length / 2, 8.55), "steel", skip="yY")
            # Fascia joints every 6 m and a downspout beside the pier.
            for y in (3.0, 9.0, 15.0, 21.0):
                s.box((0.006, 0.05, 0.9), (side * 4.302, y, 7.87), "concrete_dark", skip="zZ")
            s.tube([(side * 1.85, mid + 0.92, 6.35), (side * 1.85, mid + 0.92, 5.1), (side * 0.62, mid + 0.88, 3.7),
                    (side * 0.62, mid + 0.86, 0.5)], 0.06, "steel_dark", 5)
        for side in (-1, 1):
            c = side * GUIDE_X
            for dx in (-RAIL_AT, RAIL_AT):
                s.box((0.42, length, 0.145), (c + dx, length / 2, 7.572), "concrete_dark", skip="zyY")
            rails(s, c, GUIDE_RAIL_Z, 0, length)
            third_rail(s, c + side * 1.32, GUIDE_RAIL_Z - 0.02, 0, length, side, (2.0, 7.0, 12.0, 17.0, 22.0))
        s.box((0.7, length, 0.22), (0, length / 2, 7.61), "concrete", skip="zyY")
        # Hammerhead pier with bearing blocks.
        oval = [(1, -0.55), (1, 0.55), (0.72, 1), (-0.72, 1), (-1, 0.55), (-1, -0.55), (-0.72, -1), (0.72, -1)]
        s.loft([[(a * w, mid + b * d, z) for a, b in oval] for z, w, d in
                ((0, 0.95, 0.80), (3.1, 0.95, 0.80), (4.0, 1.25, 0.82), (4.8, 2.0, 0.85), (5.2, 2.15, 0.85), (5.68, 2.15, 0.85))],
               "concrete", 28)
        s.loft([[(a * w, mid + b * d, z) for a, b in oval] for z, w, d in ((0, 1.2, 1.05), (0.5, 1.2, 1.05), (0.62, 1.08, 0.93))],
               "concrete_dark")
        for x in (-1.15, 1.15):
            s.box((0.6, 0.6, 0.22), (x, mid, 5.78), "trim", skip="zZ")
        return s

    lamps = [("cyan", (side * 4.25, y, 7.27), 0.4, (side, 0, 0)) for side in (-1, 1) for y in (6.0, 18.0)]
    return finish("rail_viaduct", make, lamps, length=length, track_x=GUIDE_X, rail_z=GUIDE_RAIL_Z)


def rail_track():
    length = 12.0

    def make(_):
        s = Shape()
        for side in (-1, 1):
            c = side * TRACK_X
            # Ballast shoulder, ties at 0.6 m, longer ones every fifth to carry the contact rail.
            top = TRACK_RAIL_Z - 0.20
            bed = [(c - 1.75, 0.0), (c + 1.75, 0.0), (c + 1.42, top - 0.02), (c - 1.42, top - 0.02)]
            s.sweep(bed, 0, length, "concrete_dark")
            for i in range(20):
                y, long = (i + 0.5) * 0.6, i % 5 == 2
                w, off = (2.75, side * 0.16) if long else (2.44, 0.0)
                s.box((w, 0.23, 0.16), (c + off, y, top - 0.035), "bark" if i % 7 else "concrete", skip="z")
            rails(s, c, TRACK_RAIL_Z, 0, length)
            third_rail(s, c + side * 1.30, TRACK_RAIL_Z - 0.02, 0, length, side, (1.5, 7.5))
            # Edge curb and fence.
            x = side * 5.40
            s.sweep([(x - 0.1, 0), (x + 0.1, 0), (x + 0.1, 0.42), (x + 0.07, 0.46), (x - 0.07, 0.46), (x - 0.1, 0.42)], 0, length, "concrete")
            for y in (1.5, 4.5, 7.5, 10.5):
                s.tube([(x, y, 0.45), (x, y, 2.18)], 0.034, "steel", 4, caps=True)
            for z, r in ((2.13, 0.024), (0.56, 0.018)):
                s.tube([(x, 0, z), (x, length, z)], r, "steel", 4)
            for z in (0.95, 1.35, 1.75):
                s.box((0.012, length, 0.012), (x, length / 2, z), "steel", skip="yY")
        # Centre drain and signal cable trough.
        s.box((0.55, length, 0.16), (0.5, length / 2, 0.08), "concrete", skip="zyY")
        for y in spread(1.0, 11.0, 6):
            s.box((0.5, 0.03, 0.01), (0.5, y, 0.164), "trim", skip="zxX")
        s.sweep([(-3.0, 0.0), (3.0, 0.0), (3.0, 0.03), (-3.0, 0.03)], 0, length, "concrete_dark")
        return s

    return finish("rail_track", make, length=length, track_x=TRACK_X, rail_z=TRACK_RAIL_Z)


def rail_station():
    length, bay = 48.0, 6.0
    columns = [bay * (i + 0.5) for i in range(8)]
    edge, top = 2.15, PLATFORM_Z
    lights = [bay * i for i in range(1, 8)]

    def make(lod):
        s = Shape()
        steps = 4 if lod else 8
        half = [(1.35, 0.0), (1.35, top - 0.42), (edge - 0.03, top - 0.30), (edge - 0.03, top - 0.12), (edge, top - 0.12), (edge, top)]
        s.sweep(half + [(-x, z) for x, z in half[::-1]], 0, length, "concrete", steps=steps, caps=(True, True))
        for side in (-1, 1):
            x = side * (edge - 0.33)
            s.sweep([(x - 0.3, top - 0.01), (x + 0.3, top - 0.01), (x + 0.3, top + 0.012), (x - 0.3, top + 0.012)], 0, length,
                    "hazard_yellow", steps=steps)
        # Gull-wing canopy: standing-seam roof over a steel frame, light rows in the valley.
        roof = [(0.0, 4.72), (1.25, 4.80), (2.62, 5.14), (2.66, 5.18), (2.66, 5.34), (2.60, 5.36), (1.25, 5.00), (0.0, 4.90)]
        ring = roof + [(-x, z) for x, z in roof[-2:0:-1]]
        s.sweep(ring, 0, length, "steel", 20, steps=steps, caps=(True, True))
        for side in (-1, 1):
            for a, b in zip(spread(0, length, steps + 1), spread(0, length, steps + 1)[1:]):
                corner = [(side * 2.664, a, 5.23), (side * 2.664, b, 5.23), (side * 2.664, b, 5.28), (side * 2.664, a, 5.28)]
                s.sheet(corner if side > 0 else corner[::-1], "lamp_blue", False)
        for y in columns:
            s.tube([(0, y, top), (0, y, 3.75)], 0.13, "steel_dark", 5 if lod else 12)
            if lod:
                continue
            s.lathe([(0.24, top), (0.24, top + 0.05), (0.15, top + 0.14)], "steel", (0, y, 0), 10)
            for side in (-1, 1):
                s.loft([[(side * x, y - 0.05, z - h), (side * x, y + 0.05, z - h), (side * x, y + 0.05, z), (side * x, y - 0.05, z)]
                        for x, z, h in ((0.0, 3.95, 0.35), (0.55, 4.50, 0.30), (1.3, 4.80, 0.17), (2.5, 5.10, 0.08))], "steel_dark")
        for y in lights:
            for side in (-1, 1):
                s.box((0.13, 3.8, 0.05), (side * 0.78, y, 4.70), "lamp_led", skip="Z")
                if not lod:
                    s.box((0.19, 3.9, 0.05), (side * 0.78, y, 4.745), "steel_dark")
        for y in (9.0, 39.0):
            # Back-lit advertising shelters, readable from the road on both sides.
            for side in (-1, 1):
                x = side * 0.12
                a, b = (y - 0.9, y + 0.9) if side > 0 else (y + 0.9, y - 0.9)
                s.quad([(x, a, top + 0.55), (x, b, top + 0.55), (x, b, top + 1.75), (x, a, top + 1.75)], "led_board")
            s.box((0.225, 2.0, 1.4), (0, y, top + 1.15), "paint_dark")
            if not lod:
                for dy in (-0.7, 0.7):
                    s.box((0.08, 0.12, 0.5), (0, y + dy, top + 0.24), "steel", skip="zZ")
        for y in (18.0, 30.0):
            # Hanging train-time boards across the platform.
            for d in (-1, 1):
                a, b = (-0.95, 0.95) if d < 0 else (0.95, -0.95)
                yy = y + d * 0.105
                s.quad([(a, yy, 3.72), (b, yy, 3.72), (b, yy, 4.12), (a, yy, 4.12)], "led_board")
            s.box((2.04, 0.2, 0.5), (0, y, 3.92), "paint_dark", 0 if lod else 0.02)
            if not lod:
                for x in (-0.8, 0.8):
                    s.tube([(x, y, 4.15), (x, y, 4.78)], 0.02, "steel", 5)
        if lod:
            return s
        for y in columns[1:-1:2] + [columns[-2]]:
            # Benches with slatted seat and arm frames.
            for side in (-1, 1):
                for dx in (0.34, 0.46, 0.58):
                    s.box((0.10, 1.7, 0.035), (side * dx, y + 1.35, top + 0.46), "steel", skip="yY" if dx == 0.46 else "")
                for z in (0.62, 0.76):
                    s.box((0.03, 1.7, 0.10), (side * 0.27, y + 1.35, top + z), "steel")
                for dy in (0.6, 1.35, 2.1):
                    s.box((0.36, 0.04, 0.05), (side * 0.45, y + dy, top + 0.42), "steel_dark")
                    s.box((0.05, 0.05, 0.42), (side * 0.55, y + dy, top + 0.21), "steel_dark", skip="zZ")
                    s.box((0.04, 0.04, 0.82), (side * 0.25, y + dy, top + 0.41), "steel_dark", skip="z")
        # Windbreak with radiant heaters overhead.
        y = length / 2
        for dy in (-1.5, -0.5, 0.5, 1.5):
            s.box((0.06, 0.06, 2.3), (0, y + dy, top + 1.15), "steel", skip="z")
        for z in (0.18, 2.3):
            s.box((0.05, 3.0, 0.06), (0, y, top + z), "steel", skip="yY")
        s.box((0.03, 2.94, 0.78), (0, y, top + 0.60), "steel", skip="yY")
        s.box((0.04, 3.0, 0.05), (0, y, top + 1.62), "steel", skip="yY")
        for side in (-1, 1):
            s.box((0.34, 2.4, 0.05), (side * 0.55, y, top + 2.36), "steel_dark")
            s.box((0.12, 2.2, 0.03), (side * 0.55, y, top + 2.325), "accent_warm", skip="Z")
            for dy in (-1.0, 1.0):
                s.tube([(side * 0.55, y + dy, top + 2.38), (side * 0.55, y + dy, 4.75)], 0.014, "steel", 4)
        for y in (14.2, 33.8):
            s.lathe([(0.24, top), (0.27, top + 0.8), (0.27, top + 0.86), (0.18, top + 0.95)], "steel_dark", (0, y, 0), 12)
        for y in spread(1.5, 46.5, 16):
            # Seams on the roof and frames under the overhang.
            for side in (-1, 1):
                s.bar((side * 0.05, y, 4.915), (side * 1.25, y, 5.01), 0.035, 0.05, "steel")
                s.bar((side * 1.25, y, 5.01), (side * 2.6, y, 5.37), 0.035, 0.05, "steel", caps=True)
        for y in (3.0, 27.0, 45.0):
            s.lathe([(0.09, 4.60), (0.09, 4.66), (0.06, 4.70)], "paint_dark", (1.6, y, 0.12), 8)
        return s

    lamps = [("led", (side * 0.78, y, 4.67), 1.2, DOWN) for y in lights for side in (-1, 1)]
    lamps += [("warm", (side * 0.55, 24.0, PLATFORM_Z + 2.30), 0.8, DOWN) for side in (-1, 1)]
    lamps += [("blue", (side * 2.67, y, 5.25), 0.4, (side, 0, 0)) for y in (12.0, 36.0) for side in (-1, 1)]
    return finish("rail_station", make, lamps, lod1=True, length=length, track_x=TRACK_X, platform_z=PLATFORM_Z)


def train_car():
    cab = 6.15
    side_wall = [(1.30, 0.72), (1.385, 1.02), (1.40, 1.15), (1.40, 1.84), (1.375, 2.80), (1.34, 3.02), (1.22, 3.26), (0.96, 3.44),
                 (0.50, 3.54), (0.0, 3.56)]
    doors = (1.95, 4.75)
    door_w = 1.36

    def wall_x(z):
        for (xa, za), (xb, zb) in zip(side_wall, side_wall[1:]):
            if za <= z <= zb:
                return xa + (xb - xa) * (z - za) / (zb - za)
        return side_wall[0][0]

    def outline(y, squeeze=1.0, drop=0.0, rake=0.0):
        pts = [(x * squeeze, z - drop * max(0.0, (z - 1.0) / 2.56)) for x, z in side_wall]
        lean = lambda z: rake * max(0.0, (z - 1.25) / 2.3) ** 1.5
        return [V((x, y - lean(z), z)) for x, z in pts] + [V((-x, y - lean(z), z)) for x, z in pts[-2::-1]]

    def make_half(lod):
        """Half car on +Y; the other half is the same shape turned round."""
        s = Shape()
        start = 0.42
        face = lambda y0, y1, z0, z1, m, inset=0.0, metric=False: [
            (s.window if metric else lambda c, mm: s.add(c, [(0, 1, 2, 3)], mm))(
                [(k * (wall_x(z0) - inset), a, z0), (k * (wall_x(z0) - inset), b, z0),
                 (k * (wall_x(z1) - inset), b, z1), (k * (wall_x(z1) - inset), a, z1)], m)
            for k, a, b in ((1, y0, y1), (-1, y1, y0))]
        openings = [(d - door_w / 2, d + door_w / 2) for d in doors]
        walls = [(start, openings[0][0]), (openings[0][1], openings[1][0]), (openings[1][1], cab)]
        # Roof and skirt run the full length, everything between is panelled.
        roof = [(x, z) for x, z in side_wall if z >= 3.02]
        crown = roof + [(-x, z) for x, z in roof[-2::-1]]
        n = len(crown)
        s.add([(x, y, z) for y in (start, cab) for x, z in crown],
              [(i, n + i, n + i + 1, i + 1)[::-1] for i in range(n - 1)], "rim", 40)
        for a, b in ((0.72, 1.02), (1.02, 1.15)):
            face(start, cab, a, b, "rim")
        # Bulkhead behind the bellows, so the shell never shows its inside.
        back = outline(start)
        s.add(back, [tuple(range(len(back)))], "trim")
        s.add([(-1.3, start, 0.72), (1.3, start, 0.72), (1.3, cab, 0.72), (-1.3, cab, 0.72)], [(3, 2, 1, 0)], "steel_dark")
        for y0, y1 in walls:
            if lod:
                face(y0, y1, 1.15, 1.84, "rim")
            else:
                # Fluted stainless lower panel.
                prof = [(1.40, 1.15), (1.40, 1.21)]
                for k in range(5):
                    z = 1.21 + k * 0.11
                    prof += [(1.414, z + 0.018), (1.414, z + 0.062), (1.40, z + 0.08), (1.40, z + 0.11)]
                prof.append((1.40, 1.84))
                m = len(prof)
                for side in (-1, 1):
                    s.add([(side * x, y, z) for y in (y0, y1) for x, z in prof],
                          [(i, m + i, m + i + 1, i + 1)[::side] for i in range(m - 1)], "rim")
            face(y0, y1, 2.80, 3.02, "rim")
            # Dark glazed band with recessed panes between pillars.
            count = 1 if lod else max(1, round((y1 - y0) / 1.25))
            face(y0, y1, 1.84, 1.93, "glass", -0.004)
            face(y0, y1, 2.70, 2.80, "glass", -0.004)
            marks = spread(y0, y1, count + 1)
            for i, (a, b) in enumerate(zip(marks, marks[1:])):
                face(a + 0.045, b - 0.045, 1.93, 2.70, "window_cabin", 0.004, True)
                for c, d in ((a, a + 0.045), (b - 0.045, b)):
                    face(c, d, 1.93, 2.70, "glass", -0.004)
        for y0, y1 in openings:
            mid = (y0 + y1) / 2
            inset = 0.0 if lod else 0.045
            face(y0, y1, 1.15, 1.72, "rim", inset)
            face(y0, y1, 2.78, 3.02, "rim", inset)
            for a, b in ((y0, mid), (mid, y1)):
                face(a + 0.13, b - 0.13, 1.72, 2.78, "window_cabin", inset + 0.004, True)
                for c, d in ((a, a + 0.13), (b - 0.13, b)):
                    face(c, d, 1.72, 2.78, "rim", inset)
            if lod:
                continue
            for k in (-1, 1):
                # Portal frame round the leaves, seal between them, step light above.
                for y in (y0, y1):
                    s.box((0.07, 0.05, 1.93), (k * 1.375, y, 2.04), "steel_dark", skip="x" if k > 0 else "X")
                s.box((0.10, door_w + 0.05, 0.05), (k * 1.335, mid, 3.0), "steel_dark")
                s.box((0.14, door_w, 0.04), (k * 1.36, mid, 1.13), "steel_dark")
                s.box((0.012, 0.03, 1.80), (k * 1.355, mid, 2.06), "trim")
                s.box((0.02, 0.5, 0.028), (k * 1.345, mid, 2.93), "accent_warm")
        # Livery: one slim blue band under the glazing.
        face(start, cab, 1.755, 1.80, "livery", -0.016)
        # Cab: the section tucks in and rakes back; dark mask, windscreen, lamps and destination board on the nose.
        noses = [(cab, 1.0, 0.0, 0.0), (6.75, 0.985, 0.02, 0.05), (7.12, 0.94, 0.06, 0.28), (7.32, 0.87, 0.11, 0.50)]
        if lod:
            noses = [noses[0], noses[3]]
        rings = [outline(*spec) for spec in noses]
        s.loft(rings, "rim", 42, caps=(False, False))
        nose = rings[-1]
        s.add(nose, [tuple(range(len(nose)))], "paint_dark")
        s.faces[-1] = s.faces[-1] if (nose[1] - nose[0]).cross(nose[5] - nose[0]).y > 0 else s.faces[-1][::-1]
        y_nose = lambda z: 7.32 - 0.50 * max(0.0, (z - 1.25) / 2.3) ** 1.5
        s.quad([(0.52, y_nose(3.0) + 0.05, 2.96), (-0.52, y_nose(3.0) + 0.05, 2.96), (-0.50, y_nose(3.2) + 0.05, 3.16),
                (0.50, y_nose(3.2) + 0.05, 3.16)], "led_board")
        # Windscreen in three heights so it follows the rake.
        for z0, z1 in zip((1.95, 2.4, 2.86), (2.4, 2.86)):
            w0, w1 = wall_x(z0) * 0.80, wall_x(z1) * 0.80
            s.add([(w0, y_nose(z0) + 0.03, z0), (-w0, y_nose(z0) + 0.03, z0), (-w1, y_nose(z1) + 0.03, z1), (w1, y_nose(z1) + 0.03, z1)],
                  [(0, 1, 2, 3)], "glass")
        for k in (-1, 1):
            s.box((0.34, 0.07, 0.075), (k * 0.84, 7.335, 1.50), "lamp_white")
            s.box((0.34, 0.07, 0.035), (k * 0.84, 7.335, 1.405), "lamp_tail")
            s.window([(k * 1.388, cab + (0.12 if k > 0 else 0.62), 1.98), (k * 1.388, cab + (0.62 if k > 0 else 0.12), 1.98),
                      (k * 1.374, cab + (0.58 if k > 0 else 0.12), 2.66), (k * 1.374, cab + (0.12 if k > 0 else 0.58), 2.66)], "glass")
        # Trucks: one under the cab end; the articulation truck is added with the bellows.
        truck(s, 5.05, lod)
        if not lod:
            s.box((0.5, 0.42, 0.16), (0, 7.28, 0.62), "steel_dark", 0.03)
            s.box((0.26, 0.10, 0.26), (0, 7.45, 0.62), "steel_dark", 0.02)
            s.box((2.1, 0.10, 0.34), (0, 7.12, 0.42), "steel_dark", 0.02)
            for y, w, d in ((1.75, 2.3, 1.1), (2.95, 2.2, 0.9)):
                s.box((w, d, 0.40), (0, y, 0.54), "steel_dark", 0.03, skip="Z")
        # Low-profile climate unit faired into the roof.
        unit = lambda k, z: [(x * k, 3.35 + y * (1.3 - (1 - k) * 0.6), z) for x, y in ((-0.78, -1), (0.78, -1), (0.78, 1), (-0.78, 1))]
        s.loft([unit(1, 3.44), unit(1, 3.64), unit(0.86, 3.72)], "steel", caps=(False, True))
        if not lod:
            for dy in (-0.7, 0.0, 0.7):
                s.lathe([(0.26, 3.722), (0.26, 3.735)], "steel_dark", (0, 3.35 + dy, 0), 12)
            s.prism([(-0.02, 5.7, 3.54), (-0.02, 5.95, 3.54), (-0.02, 5.90, 3.74), (-0.02, 5.82, 3.74)], (0.04, 0, 0), "paint_dark")
        return s

    def truck(s, y, lod):
        for dy in (-0.92, 0.92):
            for side in (-1, 1):
                s.lathe([(0.35, -0.065), (0.35, 0.05), (0.22, 0.065)] if not lod else [(0.35, -0.06), (0.35, 0.06)], "steel_dark",
                        (side * 0.75, y + dy, 0.35), 6 if lod else 14, rot=turn(90 * side, "Y").to_3x3(), caps=(not lod, True))
                if not lod:
                    s.box((0.17, 0.30, 0.26), (side * 1.0, y + dy, 0.36), "steel_dark", 0.03)
                    s.lathe([(0.10, 0.0), (0.10, 0.03)], "steel", (side * 1.085, y + dy, 0.36), 8, rot=turn(90 * side, "Y").to_3x3(),
                            caps=(False, True))
        for side in (-1, 1):
            beam = [(side * 0.93, y + a, z) for a, z in ((-1.2, 0.50), (-0.5, 0.36), (0.5, 0.36), (1.2, 0.50), (1.2, 0.62), (0.5, 0.56),
                                                        (-0.5, 0.56), (-1.2, 0.62))]
            s.prism(beam[::3] if lod else beam, (side * 0.13, 0, 0), "steel_dark")
            if not lod:
                s.lathe([(0.15, 0.50), (0.15, 0.72)], "rubber", (side * 1.0, y, 0), 10, caps=(False, False))
                s.box((0.34, 0.30, 0.04), (side * 1.17, y, 0.27), "steel")
                s.box((0.07, 0.16, 0.14), (side * 1.02, y, 0.35), "steel_dark", skip="Z")
        if not lod:
            s.box((1.7, 0.36, 0.24), (0, y, 0.5), "steel_dark")

    def make(lod):
        s = Shape()
        half = make_half(lod)
        s.place(half)
        s.place(half, turn(180))
        # Bellows between the halves over a shared truck.
        pleats = 1 if lod else 8
        rings = []
        for i in range(2 * pleats + 1):
            y = -0.43 + 0.86 * i / (2 * pleats)
            rings.append([V((x * k, y, 0.95 + (z - 0.95) * k)) for k in ((0.965 if i % 2 else 0.925),)
                          for x, z in ([(1.36, 0.95), (1.38, 2.8), (1.2, 3.24), (0.5, 3.5), (-0.5, 3.5), (-1.2, 3.24), (-1.38, 2.8), (-1.36, 0.95)])])
        s.loft(rings, "rubber", caps=(False, False))
        truck(s, 0.0, lod)
        return s

    lamps = []
    for d in (-1, 1):
        for side in (-1, 1):
            lamps.append(("white", (side * 0.84, d * 7.38, 1.50), 0.34, (0, d, 0)))
            lamps.append(("red", (side * 0.84, d * 7.38, 1.405), 0.30, (0, d, 0)))
    return finish("train_car", make, lamps, lod1=True)


# Work zone

def barrel():
    def make(_):
        s = Shape()
        body = [(0.292, 0.09), (0.285, 0.28), (0.272, 0.285), (0.268, 0.44), (0.256, 0.445), (0.252, 0.60), (0.241, 0.605),
                (0.237, 0.76), (0.226, 0.765), (0.222, 0.90), (0.20, 0.935)]
        looks = ["hazard_orange", None, "hazard_white", None, "hazard_orange", None, "hazard_white", None, "hazard_orange", "hazard_orange"]
        for (a, b), look in zip(zip(body, body[1:]), looks):
            s.lathe([a, b], look or "hazard_orange", sides=16, smooth=40, caps=(False, False))
        s.lathe([(0.20, 0.935), (0.185, 0.915), (0.05, 0.915)], "hazard_orange", sides=16, caps=(False, True))
        s.lathe([(0.40, 0.0), (0.40, 0.035), (0.33, 0.10), (0.292, 0.10)], "rubber", sides=16, caps=(False, False))
        s.tube([(-0.11, 0, 0.91), (-0.10, 0, 1.0), (0.10, 0, 1.0), (0.11, 0, 0.91)], 0.018, "trim", 6)
        return s

    return finish("barrel", make)


def arrow_truck():
    axles = (-0.95, 3.05)
    board = (-1.05, 2.62, 3.90, 1.28)

    def wheel(s, x, y, side, dual, lod):
        rot = turn(90 * side, "Y").to_3x3()
        for off in ((0.0, -0.30) if dual else (0.0,)):
            at = (x + side * off, y, 0.44)
            s.lathe([(0.26, -0.12), (0.42, -0.12), (0.44, -0.08), (0.44, 0.08), (0.42, 0.12), (0.26, 0.12)] if not lod else
                    [(0.44, -0.12), (0.44, 0.12)], "rubber", at, 8 if lod else 16, rot=rot, caps=(lod == 1, lod == 1))
            if off or lod:
                continue
            s.lathe([(0.26, 0.12), (0.24, 0.06), (0.12, 0.03 if dual else 0.09), (0.10, 0.12), (0.06, 0.14)], "rim", at, 16, rot=rot,
                    caps=(False, True))

    def make(lod):
        s = Shape()
        for side in (-1, 1):
            wheel(s, side * 1.02, axles[1], side, False, lod)
            wheel(s, side * 1.02, axles[0], side, True, lod)
            s.box((0.09, 6.3, 0.22), (side * 0.42, 1.05, 0.72), "steel_dark")
        # Conventional cab: hood, raked screen, roof and rounded sides from stacked side profiles.
        side_view = [(1.75, 0.62), (4.42, 0.62), (4.5, 0.75), (4.48, 1.32), (4.36, 1.46), (3.42, 1.64), (2.82, 2.46), (2.62, 2.56),
                     (1.95, 2.56), (1.75, 2.44)]
        mid_y, mid_z = 3.0, 1.4
        slab = lambda x, k: [(x, mid_y + (y - mid_y) * k, mid_z + (z - mid_z) * k) for y, z in side_view]
        tuck = lambda x, k, pull: [(x - math.copysign(pull * max(0.0, z - 1.6), x), y, z) for _, y, z in slab(x, k)]
        s.loft([tuck(-1.08, 0.965, 0.13), tuck(-1.02, 1.0, 0.13), tuck(1.02, 1.0, 0.13), tuck(1.08, 0.965, 0.13)], "hazard_white", 0)
        glass_x = lambda z: 1.083 - 0.13 * max(0.0, z - 1.6)
        a, b = V((0, 3.36, 1.70)), V((0, 2.86, 2.38))
        n = V((0, b.z - a.z, a.y - b.y)).normalized() * 0.02
        s.add([V((x, *p[1:])) + n for x, p in ((0.94, a), (-0.94, a), (-0.86, b), (0.86, b))], [(0, 1, 2, 3)], "glass")
        for side in (-1, 1):
            pane = [(3.16, 1.66), (2.78, 2.30), (2.05, 2.30), (2.05, 1.60)]
            s.add([(side * (glass_x(z) + 0.004), y, z) for y, z in pane], [(0, 1, 2, 3)[::side]], "glass")
            # Wheel arch, mirror, step and headlamp.
            r = 0.56
            arch = [(side * 1.087, axles[1] + r * math.cos(t), 0.44 + r * math.sin(t)) for t in spread(math.radians(18), math.radians(162), 5 if lod else 9)]
            s.add(arch, [tuple(range(len(arch)))[::side]], "trim")
            s.box((0.36, 0.05, 0.20), (side * 0.80, 4.47, 1.02), "lamp_head", skip="y")
            s.box((0.12, 0.05, 0.12), (side * 0.99, 4.45, 1.22), "lamp_marker", skip="y")
            if lod:
                continue
            s.tube([(side * 1.04, 3.05, 1.72), (side * 1.32, 3.12, 1.80), (side * 1.32, 3.12, 2.20)], 0.018, "trim", 5)
            s.box((0.20, 0.09, 0.40), (side * 1.32, 3.10, 2.02), "trim", 0.02)
            s.box((0.26, 0.75, 0.06), (side * 0.98, 2.15, 0.46), "steel")
            s.box((0.015, 0.16, 0.035), (side * 1.088, 2.18, 1.46), "chrome")
            s.box((0.008, 0.015, 1.5), (side * 1.075, 1.98, 1.45), "trim")
            s.box((0.012, 2.1, 0.13), (side * 1.088, 2.95, 1.28), "hazard_orange")
        s.box((0.95, 0.05, 0.50), (0, 4.50, 1.05), "trim")
        s.box((2.16, 0.14, 0.24), (0, 4.43, 0.66), "steel", 0 if lod else 0.03)
        # Flatbed with stake rails, cone stacks and tool box.
        s.box((2.36, 3.95, 0.14), (0, -0.30, 1.06), "steel_dark")
        s.box((2.38, 0.08, 1.25), (0, 1.62, 1.72), "steel_dark")
        for side in (-1, 1):
            for z in (1.35, 1.62):
                s.box((0.03, 3.7, 0.08), (side * 1.15, -0.30, z), "hazard_orange" if z > 1.5 else "steel")
            for y in spread(-2.1, 1.4, 3 if lod else 5):
                s.box((0.05, 0.05, 0.60), (side * 1.16, y, 1.42), "steel", skip="z")
            s.box((0.02, 0.95, 0.44), (side * 1.13, axles[0], 0.80), "rubber")
        if not lod:
            for x, y in ((-0.62, 0.95), (0.0, 0.95), (0.62, 0.95), (-0.62, 0.3)):
                s.box((0.38, 0.38, 0.04), (x, y, 1.15), "hazard_orange")
                s.lathe([(0.15, 1.16), (0.115, 1.42)], "hazard_orange", (x, y, 0), 10, caps=(False, False))
                s.lathe([(0.118, 1.42), (0.09, 1.60)], "hazard_white", (x, y, 0), 10, caps=(False, False))
                s.lathe([(0.09, 1.60), (0.04, 1.98)], "hazard_orange", (x, y, 0), 10)
            s.box((1.9, 0.55, 0.52), (0, -0.55, 1.40), "steel", 0.03)
        # Arrow board on a braced mast.
        y, lo, hi, w = board
        s.quad([(-w, y - 0.075, lo), (w, y - 0.075, lo), (w, y - 0.075, hi), (-w, y - 0.075, hi)], "arrow_board")
        s.box((2 * w + 0.10, 0.12, hi - lo + 0.10), (0, y, (lo + hi) / 2), "paint_dark", 0 if lod else 0.02)
        for x in (-0.62, 0.62):
            s.box((0.09, 0.09, 1.95), (x, y + 0.12, 2.10), "steel")
            s.tube([(x, y + 0.12, 2.5), (x, y + 1.05, 1.15)], 0.035, "steel", 3 if lod else 6)
            if not lod:
                s.box((0.05, 0.05, hi - lo), (x, y + 0.09, (lo + hi) / 2), "steel")
        if not lod:
            s.box((1.24, 0.06, 0.08), (0, y + 0.12, 2.3), "steel")
            s.box((0.5, 0.12, 0.34), (0, y + 0.13, 3.3), "steel_dark", 0.02)
            for x in spread(-w + 0.2, w - 0.2, 6):
                s.box((0.03, 0.02, hi - lo - 0.1), (x, y + 0.065, (lo + hi) / 2), "steel_dark")
        # Beacons on the cab guard and on the board.
        for x in (-0.85, 0.85):
            s.box((0.24, 0.14, 0.05), (x, 1.62, 2.37), "steel_dark")
            s.lathe([(0.09, 2.39), (0.085, 2.50), (0.05, 2.53)], "lamp_strobe", (x, 1.62, 0), 6 if lod else 10)
        # Tail lamps and the truck-mounted attenuator folded down behind.
        for side in (-1, 1):
            s.box((0.30, 0.06, 0.13), (side * 0.98, -2.30, 0.98), "lamp_tail", skip="Y")
            s.box((0.18, 0.06, 0.13), (side * 0.72, -2.30, 0.98), "lamp_turn_l" if side < 0 else "lamp_turn_r", skip="Y")
        s.box((2.38, 0.05, 0.22), (0, -2.28, 1.00), "steel_dark")
        for side in (-1, 1):
            s.box((0.12, 0.55, 0.16), (side * 0.5, -2.30, 0.62), "steel_dark")
        cells = ((-2.50, -3.14), (-3.18, -3.82), (-3.86, -4.46))
        for a, b in cells:
            s.box((2.30, a - b, 0.62), (0, (a + b) / 2, 0.62), "hazard_yellow", 0 if lod else 0.03)
        for y in (-3.16, -3.84):
            s.box((2.22, 0.04, 0.54), (0, y, 0.62), "steel_dark", skip="yY")
        # Chevron striping on the impact face, clipped to the panel.
        s.box((2.34, 0.05, 0.66), (0, -4.475, 0.62), "hazard_yellow")
        lo, hi = 0.30, 0.94
        for side in (-1, 1):
            for k in range(5):
                u = 0.05 + k * 0.27
                pts = [(u, lo), (u + 0.13, lo), (u + 0.13 - 0.34, hi), (u - 0.34, hi)]
                # Clip each slanted stripe at the centreline, where the two sides meet as a chevron.
                clipped = []
                for (xa, za), (xb, zb) in zip(pts, pts[1:] + pts[:1]):
                    if xa > 0:
                        clipped.append((xa, za))
                    if xa * xb < 0:
                        clipped.append((0.0, za + (zb - za) * -xa / (xb - xa)))
                s.add([(side * min(x, 1.15), -4.503, z) for x, z in clipped], [tuple(range(len(clipped)))[::side]], "trim")
        for side in (-1, 1):
            s.box((0.12, 0.03, 0.08), (side * 1.02, -4.505, 0.985), "lamp_tail")
            if not lod:
                s.tube([(side * 0.95, -2.55, 0.32), (side * 0.95, -2.55, 0.10)], 0.03, "steel", 5)
                s.lathe([(0.09, -0.03), (0.09, 0.03)], "rubber", (side * 0.95, -2.55, 0.09), 8, rot=turn(90, "Y").to_3x3())
        return s

    y, lo, hi, w = board
    lamps = [("arrow", (0, y - 0.08, (lo + hi) / 2), 2 * w, BACK)]
    lamps += [("strobe", (x, 1.62, 2.46), 0.18, None) for x in (-0.85, 0.85)]
    lamps += [("tail", (side * 0.98, -2.34, 0.98), 0.3, BACK) for side in (-1, 1)]
    lamps += [("tail", (side * 1.02, -4.52, 0.985), 0.12, BACK) for side in (-1, 1)]
    lamps += [("marker", (side * 0.99, 4.48, 1.22), 0.12, (0, 1, 0)) for side in (-1, 1)]
    lamps += [("turn_l", (-0.72, -2.34, 0.98), 0.18, BACK), ("turn_r", (0.72, -2.34, 0.98), 0.18, BACK)]
    lamps += [("head", (side * 0.80, 4.50, 1.02), 0.36, (0, 1, 0)) for side in (-1, 1)]
    return finish("arrow_truck", make, lamps, lod1=True)


# Scenery

def bare_tree(name, height, seed, spread_at, limbs):
    """Leafless tree grown as a branch skeleton once, then skinned at two levels of detail."""
    rng = random.Random(seed)
    skeleton = []

    def grow(start, direction, length, radius, level):
        steps = (7, 4, 2, 1)[level]
        pts, radii, d, p = [start], [radius], direction.normalized(), start
        for i in range(steps):
            jitter = V((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.6, 0.6))) * (0.05, 0.16, 0.22, 0.2)[level]
            lift = Z * (0.10, 0.17, 0.10, 0.05)[level]
            d = (d + jitter + lift).normalized()
            p = p + d * length / steps
            pts.append(p)
            radii.append(radius * (1 - (0.86, 0.80, 0.75, 1.0)[level] * (i + 1) / steps))
        skeleton.append((level, pts, radii))
        if level == 3:
            return
        count = (limbs, 5, 4)[level]
        for k in range(count):
            t = spread_at + (1 - spread_at) * (k + rng.uniform(0.1, 0.7)) / count if level == 0 else 0.25 + 0.75 * (k + rng.random() * 0.8) / count
            t = min(t, 0.985)
            f = t * steps
            i = min(int(f), steps - 1)
            at = pts[i].lerp(pts[i + 1], f - i)
            r = radii[i] + (radii[i + 1] - radii[i]) * (f - i)
            along = (pts[i + 1] - pts[i]).normalized()
            spin = k * 2.4 + rng.uniform(-0.5, 0.5)
            side = along.cross(Y if abs(along.y) < 0.8 else X).normalized()
            side = side * math.cos(spin) + along.cross(side) * math.sin(spin)
            open_ = math.radians(rng.uniform(38, 62) if level else 62 - 30 * t + rng.uniform(-6, 6))
            child = along * math.cos(open_) + side * math.sin(open_)
            share = (0.60 * (1.22 - 0.78 * t), 0.52 * (1.15 - 0.5 * t), 0.62)[level]
            grow(at, child, length * share * rng.uniform(0.85, 1.12), max(r * (0.62, 0.62, 0.6)[level], 0.008), level + 1)

    grow(V((0, 0, 0)), V((rng.uniform(-0.05, 0.05), rng.uniform(-0.05, 0.05), 1)), height * 0.86, height * 0.0175, 0)
    fit = height / max(p.z for _, pts, _ in skeleton for p in pts)

    def make(lod):
        s = Shape()
        for level, pts, radii in skeleton:
            pts = [p * fit for p in pts]
            if level == 0:
                flared = [radii[0] * 1.55, *radii[1:]] if not lod else radii
                first = [pts[0], pts[0].lerp(pts[1], 0.35), *pts[1:]]
                s.tube(first if not lod else pts[::2] + pts[-1:], [flared[0], radii[0], *radii[1:]] if not lod else radii[::2] + radii[-1:],
                       "bark", 4 if lod else 8)
            elif level == 1:
                s.tube(pts[::4] if lod else pts, radii[::4] if lod else radii, "bark", 3 if lod else 5)
            elif level == 2 and not lod:
                s.tube(pts, radii, "bark", 3)
            elif level == 2 or not lod:
                a, b, r = pts[0], pts[-1], max(radii[0], 0.02 if lod else 0.007)
                d = (b - a).normalized()
                side = d.cross(Y if abs(d.y) < 0.9 else X).normalized() * r
                other = d.cross(side)
                base = [a + side * math.cos(t) + other * math.sin(t) for t in (0, 2.094, 4.189)]
                s.add([*base, b], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], "bark", 130)
        return s

    return finish(name, make, lod1=True)


def tree_bare_a():
    return bare_tree("tree_bare_a", 9.0, 11, 0.24, 13)


def tree_bare_b():
    return bare_tree("tree_bare_b", 13.0, 29, 0.28, 15)


def pylon():
    height = 44.0
    waist = [(0.0, 3.6), (26.0, 1.15), (41.0, 0.75), (43.2, 0.12)]
    arms = [(27.5, 6.4), (32.8, 7.6), (38.1, 6.0)]

    def half(z):
        for (za, a), (zb, b) in zip(waist, waist[1:]):
            if z <= zb:
                return a + (b - a) * (z - za) / (zb - za)
        return waist[-1][1]

    levels = [0.0, 6.2, 11.6, 16.2, 20.2, 23.6, 26.4, 29.0, 31.6, 34.2, 36.8, 39.2, 41.0]
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    at = lambda c, z: V((c[0] * half(z), c[1] * half(z), z))

    def make(lod):
        s = Shape()
        sides = 3 if lod else 4
        rows = levels[::2] if lod else levels
        for c in corners:
            s.tube([at(c, z) for z in (0.0, 26.0, 41.0)] + [V((0, 0, 43.3))], [0.13, 0.10, 0.08, 0.05], "steel", sides)
            s.lathe([(0.45, 0.0), (0.45, 0.42), (0.40, 0.48)], "concrete", at(c, 0), 6 if lod else 10, caps=(False, True))
        for i, (a, b) in enumerate(zip(rows, rows[1:])):
            for j, c in enumerate(corners):
                d = corners[(j + 1) % 4]
                r = 0.055 if a < 24 else 0.042
                s.tube([at(c, a), at(d, b)], r, "steel", 3)
                if not lod:
                    s.tube([at(d, a), at(c, b)], r, "steel", 3)
                s.tube([at(c, b), at(d, b)], r, "steel", 3)
                if not lod and i < 3:
                    # Redundant bracing in the tall lower panels.
                    mid = (at(c, a) + at(d, b) + at(d, a) + at(c, b)) / 4
                    for leg in (c, d):
                        s.tube([at(leg, a).lerp(at(leg, b), 0.5), mid], 0.035, "steel", 3)
        for z, reach in arms:
            for side in (-1, 1):
                tip = V((side * reach, 0, z + 0.25))
                root = half(z)
                for y in (-1, 1):
                    low, high = V((side * root, y * root, z)), V((side * half(z + 1.7), y * half(z + 1.7), z + 1.7))
                    s.tube([low, tip], 0.055, "steel", 3)
                    s.tube([high, tip], 0.05, "steel", 3)
                    if lod:
                        continue
                    for k in range(1, 4):
                        f, g = k / 4, (k - 0.5) / 4
                        s.tube([low.lerp(tip, f), high.lerp(tip, g)], 0.03, "steel", 3)
                        s.tube([low.lerp(tip, f), high.lerp(tip, f)], 0.03, "steel", 3)
                if not lod:
                    for k in range(1, 4):
                        a, b = V((side * root, -root, z)), V((side * root, root, z))
                        s.tube([a.lerp(tip, k / 4), b.lerp(tip, k / 4)], 0.03, "steel", 3)
                # Suspension insulator string and conductor clamp.
                x, top = side * reach, z + 0.2
                if lod:
                    s.tube([(x, 0, top), (x, 0, top - 2.3)], 0.10, "trim", 3)
                else:
                    discs = [(0.03, top - 0.25)]
                    for k in range(6):
                        zz = top - 0.35 - k * 0.27
                        discs += [(0.14, zz - 0.05), (0.05, zz - 0.13)]
                    s.lathe(discs, "trim", (x, 0, 0), 7, smooth=30)
                    s.tube([(x, 0, top), (x, 0, top - 2.3)], 0.022, "steel", 3)
                    s.box((0.07, 0.5, 0.09), (x, 0, top - 2.3), "steel")
        # Ground-wire peak and obstruction light.
        s.tube([(0, 0, 43.0), (0, 0, height - 0.28)], 0.05, "steel", 4)
        s.lathe([(0.12, height - 0.30), (0.13, height - 0.10), (0.06, height)], "lamp_red", sides=6 if lod else 8)
        if not lod:
            s.box((0.9, 0.02, 0.6), (0, -half(3.4) - 0.07, 3.4), "hazard_yellow")
            for c in corners:
                # Anti-climb bars reaching in from each leg.
                p, q = at(c, 4.2), at(corners[(corners.index(c) + 1) % 4], 4.2)
                s.tube([p, p.lerp(q, 0.25)], 0.02, "steel_dark", 3)
                s.tube([p.lerp(q, 0.75), q], 0.02, "steel_dark", 3)
        return s

    return finish("pylon", make, [("red", (0, 0, height - 0.15), 0.3, None)], lod1=True)


def billboard_led():
    w, z0, z1 = 7.0, 9.6, 14.6
    mid = (z0 + z1) / 2

    def make(lod):
        s = Shape()
        s.quad([(-w, -0.95, z0), (w, -0.95, z0), (w, -0.95, z1), (-w, -0.95, z1)], "led_board")
        # Cabinet frame, module backs and louvred cooling bays.
        s.box((2 * w + 0.24, 0.42, z1 - z0 + 0.24), (0, -0.735, mid), "paint_dark", 0 if lod else 0.03)
        s.tube([(0, 0.35, 0.5), (0, 0.35, z0 + 0.35)], 0.56, "steel_dark", 8 if lod else 18)
        s.lathe([(1.35, 0.0), (1.35, 0.42), (1.25, 0.5)], "concrete", (0, 0.35, 0), 8 if lod else 16, caps=(False, True))
        s.box((13.2, 0.62, 0.72), (0, 0.35, z0 + 0.45), "steel_dark", 0 if lod else 0.02)
        for x in spread(-6.0, 6.0, 3 if lod else 7):
            s.box((0.16, 0.22, z1 - z0 - 0.2), (x, -0.36, mid + 0.05), "steel")
            s.bar((x, 0.35, z0 + 0.8), (x, -0.36, z1 - 1.0), 0.10, 0.10, "steel")
        if lod:
            s.box((14.4, 0.8, 0.06), (0, -1.45, z0 - 0.42), "steel_dark")
            s.box((13.2, 0.65, 0.06), (0, 1.02, z0 + 0.84), "steel_dark")
            handrail(s, [(x, -1.85, z0 - 0.38) for x in spread(-7.2, 7.2, 5)], 0.36, lod, rails=(1.0,))
            handrail(s, [(x, 1.35, z0 + 0.9) for x in spread(-6.6, 6.6, 5)], 1.07, lod)
            s.box((0.46, 0.05, z0 - 0.9), (0, 1.12, (z0 + 4.7) / 2 - 0.45), "steel_dark")
            return s
        s.lathe([(0.88, 0.50), (0.88, 0.56)], "steel", (0, 0.35, 0), 16, 0)
        for k in range(12):
            t = 2 * math.pi * k / 12
            s.studs([(math.cos(t) * 0.76, 0.35 + math.sin(t) * 0.76, 0.55)], h=0.14, r=0.035)
            if k % 2:
                s.sheet([(math.cos(t) * r, 0.35 + math.sin(t) * r, z) for r, z in ((0.55, 0.56), (0.86, 0.56), (0.55, 1.05))], "steel_dark")
        for i in range(7):
            for j in range(3):
                x, z = -6.0 + i * 2.0, z0 + 0.84 + j * 1.66
                s.box((1.5, 0.05, 1.25), (x, -0.51, z), "steel_dark", 0.02)
        # Service walkways front and back, ladder with hoops, photocell and power cabinet.
        grating(s, -7.2, 7.2, -1.85, -1.10, z0 - 0.42, lod, 1.2)
        handrail(s, [(x, -1.85, z0 - 0.38) for x in spread(-7.2, 7.2, 9)], 0.36, lod, rails=(1.0,))
        grating(s, -6.6, 6.6, 0.70, 1.35, z0 + 0.84, lod, 1.65)
        handrail(s, [(x, 1.35, z0 + 0.9) for x in spread(-6.6, 6.6, 9)], 1.07, lod)
        for x in spread(-6.0, 6.0, 5):
            s.bar((x, 0.40, z0 - 0.02), (x, -1.86, z0 - 0.48), 0.07, 0.10, "steel", caps=True)
        for x in (-0.22, 0.22):
            s.tube([(x, 1.12, 2.8), (x, 1.12, z0 + 1.9)], 0.022, "steel", 4)
        for z in spread(3.0, z0 + 0.8, 19):
            s.box((0.44, 0.024, 0.024), (0, 1.12, z), "steel", skip="xX")
        for z in (4.4, 6.0, 7.6, 9.2):
            s.tube([(0.36 * math.cos(t), 1.12 + 0.70 * math.sin(t), z) for t in spread(0, math.pi, 6)], 0.016, "steel", 3)
        s.box((0.62, 0.34, 0.95), (0, -0.36, 1.6), "steel", 0.025)
        s.tube([(0.2, -0.24, 2.05), (0.2, -0.24, z0 - 0.1)], 0.035, "steel_dark", 5)
        for x in (-5.4, 5.4):
            s.tube([(x, -0.75, z1 + 0.1), (x, -0.75, z1 + 0.42)], 0.03, "steel", 5)
            s.box((0.18, 0.34, 0.14), (x, -0.92, z1 + 0.48), "steel_dark", 0.02)
        return s

    return finish("billboard_led", make, [("sign", (0, -0.96, mid), 14.0, BACK)], lod1=True)


BUILDERS = {fn.__name__: fn for fn in (
    gantry_truss, gantry_smart, gantry_cantilever, sign_large, sign_post, sign_diamond, signal_head,
    lamp_highmast, lamp_twin, lamp_arm, lamp_trench,
    barrier_jersey, barrier_glare, guardrail, wall_trench, wall_sound,
    overpass_steel, overpass_concrete, bridge_ped, toll_arch,
    rail_viaduct, rail_track, rail_station, train_car,
    barrel, arrow_truck, tree_bare_a, tree_bare_b, pylon, billboard_led)}

if __name__ == "__main__":
    nl.build("highway.glb", BUILDERS)
