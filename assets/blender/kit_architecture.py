"""Buildings, airport and skyline for NIGHTLINE 90 -> public/models/architecture.glb.

Each asset is one function that fills a `Kit`. It runs twice: `k.hi` adds the relief for LOD0, the
second pass keeps the massing, facades and lamps for LOD1. Real relief follows FLOOR and 3 m bays.
"""
import math
import os
import random
import sys
from contextlib import contextmanager

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl  # noqa: E402

FLOOR = 3.8
BOX = {"b": (0, 2, 3, 1), "t": (4, 5, 7, 6), "s": (0, 1, 5, 4), "e": (1, 3, 7, 5), "n": (3, 2, 6, 7), "w": (2, 0, 4, 6)}


def rect(x0, x1, y0, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def chamfer(x0, x1, y0, y1, c):
    return [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]


def notched(x0, x1, y0, y1, c):
    return [(x0 + c, y0), (x1 - c, y0), (x1 - c, y0 + c), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1 - c),
            (x1 - c, y1), (x0 + c, y1), (x0 + c, y1 - c), (x0, y1 - c), (x0, y0 + c), (x0 + c, y0 + c)]


def ngon(cx, cy, r, n, phase=0.0):
    return [(cx + r * math.cos(phase + 2 * math.pi * i / n), cy + r * math.sin(phase + 2 * math.pi * i / n)) for i in range(n)]


def offset(poly, d):
    """Counter-clockwise polygon grown outward by d with mitred corners."""
    out, n = [], len(poly)
    for i in range(n):
        p, a, b = Vector(poly[i]), Vector(poly[i - 1]), Vector(poly[(i + 1) % n])
        e, f = (p - a).normalized(), (b - p).normalized()
        n1, n2 = Vector((e.y, -e.x)), Vector((f.y, -f.x))
        q = p + (n1 + n2) * (d / (1 + n1.dot(n2)))
        out.append((q.x, q.y))
    return out


def scaled(poly, sx, sy=None, c=(0, 0)):
    sy = sx if sy is None else sy
    return [(c[0] + (x - c[0]) * sx, c[1] + (y - c[1]) * sy) for x, y in poly]


def frame(at, u, v):
    """Local axes for work on a wall: x along u, y along v, z out of the wall."""
    u, v = Vector(u), Vector(v)
    m = Matrix((u, v, u.cross(v))).transposed().to_4x4()
    m.translation = at
    return m


def strokes():
    left, right, stem = (-0.32, -0.13, -0.5, 0.5), (0.13, 0.32, -0.5, 0.5), (-0.095, 0.095, -0.5, 0.31)
    top, mid, foot = (-0.13, 0.32, 0.31, 0.5), (-0.13, 0.26, -0.09, 0.1), (-0.13, 0.32, -0.5, -0.31)
    return {
        "E": [left, top, mid, foot], "F": [left, top, mid], "H": [left, right, (-0.13, 0.13, -0.09, 0.1)], "L": [left, foot],
        "O": [left, right, (-0.13, 0.13, 0.31, 0.5), (-0.13, 0.13, -0.5, -0.31)], "T": [stem, (-0.32, 0.32, 0.31, 0.5)],
        "S": [(-0.32, 0.32, 0.31, 0.5), (-0.32, -0.13, 0.1, 0.31), (-0.32, 0.32, -0.09, 0.1), (0.13, 0.32, -0.31, -0.09), (-0.32, 0.32, -0.5, -0.31)],
    }


LETTERS = strokes()


def west(x, y, z=0):
    return frame((x, y, z), (0, -1, 0), (0, 0, 1))


def south(x, y, z=0):
    return frame((x, y, z), (1, 0, 0), (0, 0, 1))


def north(x, y, z=0):
    return frame((x, y, z), (-1, 0, 0), (0, 0, 1))


class Kit:
    """Collects one level of detail as a single multi-material mesh plus its lamp markers."""

    def __init__(self, hi):
        self.hi, self.m = hi, Matrix.Identity(4)
        self.verts, self.faces, self.uvs, self.slots, self.names, self.lamps = [], [], [], [], [], []

    @contextmanager
    def at(self, m):
        keep, self.m = self.m, self.m @ m
        yield self
        self.m = keep

    # --- raw geometry -------------------------------------------------------------------------
    def add(self, mat, verts, faces, uvs=None, world=False):
        """`mat` is a name or one name per face. Without uvs, faces get box-projected metres."""
        pts = [Vector(v) for v in verts] if world else [self.m @ Vector(v) for v in verts]
        flip = not world and self.m.determinant() < 0
        base, c = len(self.verts), 0
        self.verts += pts
        for i, f in enumerate(faces):
            name = mat if isinstance(mat, str) else mat[i]
            if name not in self.names:
                self.names.append(name)
            uv = uvs[c:c + len(f)] if uvs else None
            c += len(f)
            f = list(f)
            if flip:
                f.reverse()
                uv = uv and uv[::-1]
            if not uv:
                n = Vector((0, 0, 0))
                for a, b in zip(f[1:], f[2:]):
                    n += (pts[a] - pts[f[0]]).cross(pts[b] - pts[f[0]])
                n.normalize()
                t = Vector((-n.y, n.x, 0)).normalized()
                uv = [(pts[j].x, pts[j].y) if abs(n.z) > 0.7 else (pts[j].dot(t), pts[j].z) for j in f]
            self.faces.append([base + j for j in f])
            self.uvs += uv
            self.slots.append(self.names.index(name))

    def object(self):
        ob = nl.mesh(self.verts, self.faces, self.names[0], self.uvs)
        for name in self.names[1:]:
            ob.data.materials.append(nl.mat(name))
        ob.data.polygons.foreach_set("material_index", self.slots)
        return ob

    def lamp(self, kind, at, size=0.4, facing=None):
        if self.hi:
            f = facing and tuple((self.m.to_3x3() @ Vector(facing)).normalized())
            self.lamps.append((kind, tuple(self.m @ Vector(at)), size, f))

    def facade(self, mat, bl, br, tr, tl, u0=0.0, v0=None):
        """Window wall through nl.facade. UVs are re-projected so sloped tops keep level floors and u0 runs on."""
        c = [self.m @ Vector(p) for p in (bl, br, tr, tl)]
        if self.m.determinant() < 0:
            c = [c[1], c[0], c[3], c[2]]
        ob = nl.facade(c, mat)
        me = ob.data
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(me)
        e = (c[1] - c[0]).normalized()
        up = c[3] - c[0]
        up = (up - e * up.dot(e)).normalized()
        v0 = c[0].z if v0 is None else v0
        self.add(mat, c, [(0, 1, 2, 3)], [(u0 + (p - c[0]).dot(e), v0 + (p - c[0]).dot(up)) for p in c], world=True)

    # --- solids -------------------------------------------------------------------------------
    def poly(self, mat, pts):
        self.add(mat, pts, [tuple(range(len(pts)))])

    def box(self, mat, x0, x1, y0, y1, z0, z1, skip=""):
        v = [(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
        self.add(mat, v, [f for key, f in BOX.items() if key not in skip])

    def walls(self, mat, poly, z0, z1, top=None):
        n, top = len(poly), top or poly
        self.add(mat, [(*p, z0) for p in poly] + [(*p, z1) for p in top],
                 [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)])

    def cap(self, mat, poly, z, down=False):
        pts = [(*p, z) for p in poly]
        self.poly(mat, pts[::-1] if down else pts)

    def prism(self, mat, poly, z0, z1, top=None, cap=None, floor=False):
        self.walls(mat, poly, z0, z1, top)
        self.cap(cap or mat, top or poly, z1)
        if floor:
            self.cap(mat, poly, z0, down=True)

    def skin(self, mat, poly, z0, z1, top=None, small=1.7, small_mat="steel_dark", u0=0.0):
        """Facades around a polygon with u running on around the corners. Short returns stay solid."""
        top, u = top or poly, u0
        for i, a in enumerate(poly):
            b, c, d = poly[(i + 1) % len(poly)], top[(i + 1) % len(poly)], top[i]
            w = math.dist(a, b)
            q = ((*a, z0), (*b, z0), (*c, z1), (*d, z1))
            if w < small:
                self.poly(small_mat, q)
            else:
                self.facade(mat, *q, u0=u)
            u += w

    def ledge(self, mat, poly, z0, z1, out, under=True, over=True):
        """Projecting band around a polygon."""
        big, n = offset(poly, out), len(poly)
        v = [(*p, z) for ring, z in ((poly, z0), (big, z0), (big, z1), (poly, z1)) for p in ring]
        rows = ([0] if under else []) + [1] + ([2] if over else [])
        self.add(mat, v, [(r * n + i, r * n + (i + 1) % n, (r + 1) * n + (i + 1) % n, (r + 1) * n + i) for r in rows for i in range(n)])

    def line(self, mat, poly, z, h=0.25, out=0.12):
        """Thin light line around a polygon. LOD0 closes the section."""
        p = offset(poly, out)
        self.walls(mat, p, z, z + h)
        if self.hi:
            q, n = offset(p, -0.15), len(p)
            v = [(*c, zz) for ring, zz in ((p, z + h), (q, z + h), (q, z), (p, z)) for c in ring]
            self.add(mat, v, [(r * n + i, r * n + (i + 1) % n, (r + 1) * n + (i + 1) % n, (r + 1) * n + i) for r in range(3) for i in range(n)])

    def parapet(self, mat, poly, z, h=1.2, t=0.4, roof="roof", out=0.15):
        """Coping with an inner face, and the roof behind it."""
        self.cap(roof, offset(poly, -t), z)
        o, i, n = offset(poly, out), offset(poly, -t), len(poly)
        rings = [(*p, z - 0.4) for p in poly] + [(*p, z - 0.4) for p in o] + [(*p, z + h) for p in o] + [(*p, z + h) for p in i] + [(*p, z) for p in i]
        self.add(mat, rings, [(r * n + a, r * n + (a + 1) % n, (r + 1) * n + (a + 1) % n, (r + 1) * n + a) for r in range(4) for a in range(n)])

    def fins(self, mat, a, b, z0, z1, step, depth=0.5, width=0.25, ends=True, z1b=None, back=False):
        """Vertical fins on the wall a->b (outside on the right). The top may slope from z1 to z1b."""
        a, b = Vector(a), Vector(b)
        e, w = (b - a).normalized(), (b - a).length
        n = Vector((e.y, -e.x))
        count = max(1, round(w / step))
        z1b = z1 if z1b is None else z1b
        for i in range(count + 1) if ends else range(1, count):
            t = min(max(w * i / count, width / 2), w - width / 2)
            top = z1 + (z1b - z1) * t / w
            p = a + e * t
            l, r = p - e * width / 2, p + e * width / 2
            lo, ro = l + n * depth, r + n * depth
            v = [(*q, z) for z in (z0, top) for q in (l, lo, ro, r)]
            self.add(mat, v, [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (4, 5, 6, 7)] + [(3, 0, 4, 7)] * back)

    def beam(self, mat, a, b, w, h=None, sides=4, caps=None, up=(0, 0, 1)):
        """Straight member between two points: rectangular for 4 sides, round for more."""
        a, b, h = Vector(a), Vector(b), h or w
        d = (b - a).normalized()
        ref = Vector(up) if abs(d.dot(Vector(up))) < 0.95 else Vector((0, 1, 0))
        s = d.cross(ref).normalized()
        t = s.cross(d)
        if sides == 4:
            ring = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        else:
            ring = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides)]
        # s x t points back along the member, so the ring runs clockwise about d
        v = [p + s * (x * w / 2) + t * (y * h / 2) for p in (a, b) for x, y in ring]
        n = sides
        f = [((i + 1) % n, i, n + i, n + (i + 1) % n) for i in range(n)]
        if w >= 0.3 if caps is None else caps:
            f += [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
        self.add(mat, v, f)

    def path(self, mat, pts, w, h=None, sides=4, up=(0, 0, 1)):
        """Bent member with closed joints. Repeating the first point at the end closes the loop."""
        pts, h, up = [Vector(p) for p in pts], h or w, Vector(up)
        loop, n, s = (pts[0] - pts[-1]).length < 1e-6, sides, None
        ring = [(-1, -1), (1, -1), (1, 1), (-1, 1)] if n == 4 else [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
        v = []
        for i, p in enumerate(pts):
            a = pts[i - 1] if i else pts[-2] if loop else p
            b = pts[i + 1] if i < len(pts) - 1 else pts[1] if loop else p
            d = (b - a).normalized()
            s = (d.cross(up) if s is None else s - d * s.dot(d)).normalized()
            t = s.cross(d)
            v += [p + s * (x * w / 2) + t * (y * h / 2) for x, y in ring]
        f = [(k * n + (i + 1) % n, k * n + i, (k + 1) * n + i, (k + 1) * n + (i + 1) % n) for k in range(len(pts) - 1) for i in range(n)]
        if not loop:
            f += [tuple(range(n)), tuple(range(len(v) - 1, len(v) - n - 1, -1))]
        self.add(mat, v, f)

    def loft(self, mat, rings, cap0=False, cap1=False, closed=True):
        """Skin rings that run counter-clockwise seen from the far end. `mat` may be fn(ring, side)."""
        n = len(rings[0])
        v = [p for r in rings for p in r]
        f, names = [], []
        for r in range(len(rings) - 1):
            for i in range(n if closed else n - 1):
                j = (i + 1) % n
                f.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
                names.append(mat if isinstance(mat, str) else mat(r, i))
        if cap0:
            f.append(tuple(range(n - 1, -1, -1)))
            names.append(mat if isinstance(mat, str) else mat(0, 0))
        if cap1:
            f.append(tuple((len(rings) - 1) * n + i for i in range(n)))
            names.append(mat if isinstance(mat, str) else mat(len(rings) - 2, 0))
        self.add(names, v, f)

    def lathe(self, mat, profile, n=16, c=(0, 0), cap0=False, cap1=False, phase=0.0):
        """Turn (radius, z) pairs around a vertical axis. A radius of 0 closes to a point."""
        v, rows = [], []
        for r, z in profile:
            if r < 1e-4:
                rows.append([len(v)] * n)
                v.append((c[0], c[1], z))
            else:
                rows.append([len(v) + i for i in range(n)])
                v += [(*p, z) for p in ngon(c[0], c[1], r, n, phase)]
        f, names = [], []
        for k, (a, b) in enumerate(zip(rows, rows[1:])):
            for i in range(n):
                j = (i + 1) % n
                q = [a[i], a[j], b[j], b[i]]
                f.append(tuple(dict.fromkeys(q)))
                names.append(mat if isinstance(mat, str) else mat[k])
        if cap0:
            f.append(tuple(rows[0][::-1]))
            names.append(mat if isinstance(mat, str) else mat[0])
        if cap1:
            f.append(tuple(rows[-1]))
            names.append(mat if isinstance(mat, str) else mat[-1])
        self.add(names, v, f)

    # --- shared pieces ------------------------------------------------------------------------
    def beacon(self, x, y, z, s=0.5, pole=0.0):
        if pole:
            self.beam("steel_dark", (x, y, z), (x, y, z + pole), 0.18 * max(1, s), sides=3)
        z += pole
        self.lathe("lamp_red", [(s * 0.5, z), (s * 0.5, z + s * 0.9), (0, z + s * 1.3)], 5, (x, y))
        self.lamp("red", (x, y, z + s * 0.6), s)

    def mast(self, x, y, z, h, r=0.3, arms=0):
        """Tapered antenna with optional panel arms and a beacon on top."""
        self.beam("steel", (x, y, z), (x, y, z + h * 0.55), r * 2, sides=5 if self.hi else 3)
        self.beam("steel", (x, y, z + h * 0.55), (x, y, z + h), r, sides=4 if self.hi else 3)
        if self.hi:
            for i in range(arms):
                zz = z + h * (0.35 + 0.18 * i)
                for s in (-1, 1):
                    self.box("steel", x + s * 0.9 - 0.12, x + s * 0.9 + 0.12, y - 0.2, y + 0.2, zz - 0.9, zz + 0.9)
                self.beam("steel_dark", (x - 0.9, y, zz), (x + 0.9, y, zz), 0.12)

    def chiller(self, x, y, z, s=1.0):
        """Rooftop cooling tower: louvred box on legs with a fan stack."""
        a, h = 2.1 * s, 3.4 * s
        if self.hi:
            for sx in (-1, 1):
                for sy in (-1, 1):
                    self.box("steel_dark", x + sx * a * 0.85 - 0.12, x + sx * a * 0.85 + 0.12, y + sy * a * 0.85 - 0.12, y + sy * a * 0.85 + 0.12, z, z + 0.8, "bt")
            self.box("steel_dark", x - a * 0.92, x + a * 0.92, y - a * 0.92, y + a * 0.92, z + 0.8, z + h - 0.9, "bt")
            self.ledge("steel", rect(x - a * 0.92, x + a * 0.92, y - a * 0.92, y + a * 0.92), z + 1.5, z + 1.75, 0.12)
            self.box("steel", x - a, x + a, y - a, y + a, z + h - 0.9, z + h)
            self.lathe(["steel", "steel", "trim"], [(a * 0.62, z + h), (a * 0.72, z + h + 1.1 * s), (a * 0.6, z + h + 1.1 * s), (a * 0.55, z + h + 0.3)], 10, (x, y), cap1=True)
        else:
            self.box("steel", x - a, x + a, y - a, y + a, z, z + h, "b")

    def penthouse(self, x0, x1, y0, y1, z, h=4.5):
        """Louvred plant room with a thin roof edge."""
        p = rect(x0, x1, y0, y1)
        self.prism("steel_dark", p, z, z + h, cap="roof")
        if self.hi:
            for i in range(1, 4):
                self.ledge("steel", p, z + h * i / 4 - 0.08, z + h * i / 4 + 0.08, 0.14)
            self.ledge("steel", p, z + h - 0.35, z + h, 0.35)

    def rail(self, pts, h=1.1, mat="steel", posts=True):
        """Two-bar handrail along points."""
        if not self.hi:
            return
        for zz in (h, h * 0.5):
            self.path(mat, [(x, y, z + zz) for x, y, z in pts], 0.08, sides=3)
        if posts:
            for p in pts:
                self.beam(mat, p, (p[0], p[1], p[2] + h), 0.08, sides=3)

    def mark(self, style, s, mat, wrap=lambda x, y: (x, y, 0.0)):
        """Abstract emblem in the local XY plane, about s tall and centred on the origin. `wrap` bends it onto a shell."""
        def flat(pts):
            self.poly(mat, [wrap(x * s, y * s) for x, y in pts])
        quad = lambda x0, x1, y0, y1: flat([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
        if style == "gate":
            quad(-0.46, -0.24, -0.5, 0.5)
            quad(0.24, 0.46, -0.5, 0.5)
            quad(-0.13, 0.13, -0.06, 0.2)
        elif style == "ring":
            for a0 in (0.35, 0.35 + math.pi):
                t = [a0 + 2.45 * i / 6 for i in range(7)]
                for a, b in zip(t, t[1:]):
                    flat([(0.33 * math.cos(a), 0.33 * math.sin(a)), (0.5 * math.cos(a), 0.5 * math.sin(a)), (0.5 * math.cos(b), 0.5 * math.sin(b)), (0.33 * math.cos(b), 0.33 * math.sin(b))])
        elif style == "corner":
            quad(-0.5, -0.28, -0.5, 0.5)
            quad(-0.28, 0.5, -0.5, -0.28)
            quad(-0.06, 0.5, -0.06, 0.5)
        elif style == "bars":
            for i, w in enumerate((1.0, 0.62, 0.84)):
                y = 0.32 - i * 0.36
                flat([(-0.5, y - 0.1), (-0.5 + w, y - 0.1), (-0.5 + w + 0.1, y + 0.1), (-0.4, y + 0.1)])

    def word(self, text, s, mat):
        """Block capitals in the local XY plane, s tall and centred on the origin."""
        for i, c in enumerate(text):
            x = (i - (len(text) - 1) / 2) * 0.86
            for x0, x1, y0, y1 in LETTERS[c]:
                self.poly(mat, [(px * s, py * s, 0) for px, py in ((x + x0, y0), (x + x1, y0), (x + x1, y1), (x + x0, y1))])

    def tank(self, x, y, z, s=1.0):
        """Timber rooftop water tank on a braced steel stand."""
        r, leg, h, n = 2.1 * s, 4.2 * s, 4.2 * s, 12 if self.hi else 7
        for sx in (-1, 1):
            for sy in (-1, 1):
                self.beam("steel_dark", (x + sx * r * 0.85, y + sy * r * 0.85, z), (x + sx * r * 0.7, y + sy * r * 0.7, z + leg), 0.24)
        if self.hi:
            for sx, sy, tx, ty in ((-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1)):
                q = r * 0.78
                self.beam("steel_dark", (x + sx * q, y + sy * q, z + 0.3), (x + tx * q, y + ty * q, z + leg - 0.3), 0.1, sides=3)
                self.beam("steel_dark", (x + tx * q, y + ty * q, z + 0.3), (x + sx * q, y + sy * q, z + leg - 0.3), 0.1, sides=3)
        self.lathe("steel_dark", [(r * 1.15, z + leg - 0.2), (r * 1.15, z + leg + 0.05)], n, (x, y), cap0=True, cap1=True)
        hoops = [(f, m) for i in range(3) for f, m in ((0.17 + i * 0.3, "bark"), (0.21 + i * 0.3, "steel_dark"))] if self.hi else []
        self.lathe([m for _, m in hoops] + ["bark", "steel_dark", "steel_dark"],
                   [(r, z + leg)] + [(r * (1 - 0.06 * f), z + leg + h * f) for f, _ in hoops] + [(r * 0.94, z + leg + h), (r * 1.1, z + leg + h), (0, z + leg + h + 1.7 * s)], n, (x, y))


def car(k, x, y, z, a=0.0, mat="paint_dark"):
    """Parked-car silhouette, nose along local +X."""
    side = [(-2.2, 0.25), (2.2, 0.25), (2.25, 0.75), (1.2, 0.95), (0.5, 1.42), (-1.1, 1.42), (-1.9, 0.98), (-2.25, 0.9)]
    with k.at(Matrix.Translation((x, y, z)) @ Matrix.Rotation(a, 4, "Z")):
        k.loft(lambda r, i: "glass" if i in (3, 5) else mat, [[(px, 0.88, pz) for px, pz in side], [(px, -0.88, pz) for px, pz in side]], True, True)


def finish(name, body, lod1=True):
    hi = Kit(True)
    body(hi)
    low = None
    if lod1:
        lo = Kit(False)
        body(lo)
        low = [lo.object()]
    return nl.asset(name, [hi.object()], low, emitters=[nl.emit(*lamp) for lamp in hi.lamps])


# --- Schaumburg offices ---------------------------------------------------------------------------
def campus_slab(k):
    """Nine-storey horizontal slab on pilotis with an off-centre glass prow and a concrete core."""
    body = notched(-11, 11, -46, 46, 1.4)
    roof, base = 9 * FLOOR, 2 * FLOOR
    k.skin("facade_hall", rect(-7, 8, -41, 41), 0, base)
    k.cap("concrete", offset(body, 0.5), base - 0.7, down=True)
    k.walls("concrete", offset(body, 0.5), base - 0.7, base + 0.5)
    k.cap("concrete", offset(body, 0.5), base + 0.5)
    k.skin("facade_office", body, base + 0.5, roof)
    for i in range(1, 4):
        z = base + i * 2 * FLOOR
        if z < roof:
            k.ledge("concrete", body, z - 0.45, z + 0.45, 0.45, under=k.hi, over=k.hi)
    ys = [-44 + 88 * i / 11 for i in range(12)]
    for y in ys if k.hi else ys[::3]:
        for x in (-9.6, 9.6):
            k.beam("concrete", (x, y, 0), (x, y, base - 0.7), 0.95, sides=8 if k.hi else 4)
    if k.hi:
        for a, b in ((body[9], body[10]), (body[3], body[4])):
            k.fins("steel", a, b, base + 0.5, roof, 6, 0.75, 0.22)
        for i in range(11):
            if not 5 <= i <= 7:
                k.box("lamp_led", -9.9, -9.5, ys[i] + 3.4, ys[i] + 4.6, base - 0.78, base - 0.7, "t")
    k.parapet("concrete", body, roof, 1.0)
    # recessed club floor under a floating roof plate
    club = rect(-7.5, 7.5, -38, 3)
    k.skin("facade_glass", club, roof, roof + FLOOR)
    plate = rect(-10.2, 10.2, -42, 5)
    k.prism("steel", plate, roof + FLOOR, roof + FLOOR + 0.5, cap="roof", floor=True)
    k.line("accent_warm", offset(plate, -0.5), roof + FLOOR - 0.2, 0.2, 0)
    # entrance prow
    prow = [(-15.5, 7), (-9, 7), (-9, 27), (-12.5, 27), (-15.5, 23.5)]
    top = roof + 2 * FLOOR
    k.skin("facade_glass", prow, base, top)
    k.skin("facade_hall", offset(prow, -0.8), 0, base)
    k.cap("steel_dark", prow, base, down=True)
    k.parapet("steel", prow, top, 1.4)
    k.line("accent_cyan", prow, top + 0.65, 0.22, 0.2)
    if k.hi:
        k.fins("steel", prow[4], prow[0], base, top, 3, 0.4, 0.14)
        for z in (base + 3 * FLOOR, base + 6 * FLOOR):
            k.ledge("steel_dark", prow, z - 0.3, z + 0.3, 0.2)
    k.prism("steel", [(-22, 9), (-14, 8), (-14, 22), (-22, 20)], 4.4, 4.75, floor=True)
    for y in (10.2, 19):
        k.beam("steel", (-21, y, 0), (-21, y, 4.4), 0.35, sides=6 if k.hi else 4)
    k.box("accent_warm", -21.6, -21.4, 9.6, 19.6, 4.28, 4.4, "t")
    k.lamp("warm", (-18, 15, 4.2), 3)
    # core and roof plant
    core = rect(-6, 6, 45, 52)
    k.prism("concrete", core, 0, roof + 7, cap="roof")
    if k.hi:
        for z in range(8, 38, 8):
            k.ledge("concrete_dark", core, z, z + 0.25, 0.06)
        k.box("facade_hall", -1.2, 1.2, 52, 52.1, 1, roof + 3, "stb")
        k.box("steel_dark", -7, 7, 44.6, 52.4, roof + 7, roof + 7.4)
    k.penthouse(-5, 6, 8, 24, roof, 5)
    for y in (29, 34.5, 40):
        k.chiller(1, y, roof + 0.2)
    with k.at(west(-15.75, 17, top - 5)):
        k.mark("gate", 5.0, "lamp_white")
    k.lamp("white", (-16.2, 17, top - 5), 5, (-1, 0, 0))
    k.mast(-3, 48, roof + 7, 9, 0.2, 2)
    k.beacon(4, 50, roof + 7, 0.5, 2)


def campus_twin(k):
    """Two mirrored 20-storey slabs with raked crowns, joined by a glass atrium."""
    base = 2 * FLOOR
    plan = [(-15, 9), (14, 9), (14, 40), (-5, 40), (-15, 31)]
    crown = lambda y: 66 + (y - 9) * 0.38
    for side in (1, -1):
        with k.at(Matrix.Scale(side, 4, (0, 1, 0))):
            u = 0
            for i, a in enumerate(plan):
                b = plan[(i + 1) % 5]
                k.facade("facade_glass", (*a, base), (*b, base), (*b, crown(b[1])), (*a, crown(a[1])), u0=u)
                u += math.dist(a, b)
                za, zb = crown(a[1]), crown(b[1])
                if k.hi:
                    k.fins("steel", a, b, base, za + 1.6, 3.0, 0.42, 0.13, z1b=zb + 1.6)
                n = Vector((b[1] - a[1], a[0] - b[0])).normalized() * 0.2
                # screen above the raked roof, with the light line tucked under its cap
                S = lambda q, z, o: (q[0] + n.x * o, q[1] + n.y * o, z)
                k.poly("steel_dark", [S(a, za, 0), S(b, zb, 0), S(b, zb + 1.7, 0), S(a, za + 1.7, 0)])
                k.poly("steel_dark", [S(b, zb, -2), S(a, za, -2), S(a, za + 1.7, -2), S(b, zb + 1.7, -2)])
                k.poly("steel", [S(a, za + 1.7, 0), S(b, zb + 1.7, 0), S(b, zb + 1.7, -2), S(a, za + 1.7, -2)])
                lit = "accent_cyan" if i in (3, 4) else "steel"
                k.poly(lit, [S(a, za + 1.4, 2.4), S(b, zb + 1.4, 2.4), S(b, zb + 1.7, 2.4), S(a, za + 1.7, 2.4)])
                k.poly("steel", [S(a, za + 1.7, 2.4), S(b, zb + 1.7, 2.4), S(b, zb + 1.7, 0), S(a, za + 1.7, 0)])
                k.poly("steel_dark", [S(b, zb + 1.4, 2.4), S(a, za + 1.4, 2.4), S(a, za + 1.4, 0), S(b, zb + 1.4, 0)])
            k.poly("roof", [(*p, crown(p[1])) for p in plan])
            k.ledge("steel_dark", plan, 10 * FLOOR - 0.9, 10 * FLOOR + 0.9, 0.5, under=k.hi, over=k.hi)
            if k.hi:
                k.ledge("steel", plan, 15 * FLOOR - 0.25, 15 * FLOOR + 0.25, 0.5)
            # arcaded base
            k.skin("facade_hall", offset(plan, -2.6), 0, base)
            k.cap("concrete", offset(plan, 0.4), base - 0.8, down=True)
            k.walls("concrete", offset(plan, 0.4), base - 0.8, base)
            k.cap("concrete", offset(plan, 0.4), base)
            k.box("concrete", -9.5, 11.6, 8.6, 11.8, 0, base - 0.8, "bt")
            for i in (3, 4, 2):
                a, b = Vector(plan[i]), Vector(plan[(i + 1) % 5])
                c = max(2, round((b - a).length / 5.5))
                for t in range(c + 1) if k.hi else (0, c):
                    p = a.lerp(b, min(max(t / c, 0.03), 0.97)) + Vector((0.8, 0)) * (1 if i > 2 else 0)
                    k.beam("concrete", (p.x, p.y - (0.8 if i == 2 else 0), 0), (p.x, p.y - (0.8 if i == 2 else 0), base - 0.8), 1.0, sides=8 if k.hi else 4)
            k.penthouse(-2, 10, 14, 30, crown(14), 7)
            k.beacon(-4.5, 39, crown(39) + 1.7, 0.6, 1.5)
            if k.hi:
                k.chiller(6, 34, crown(34) + 0.4, 0.9)
    # atrium between the slabs
    top = 13 * FLOOR
    k.facade("facade_hall", (-8, 9, 0), (-8, -9, 0), (-8, -9, top), (-8, 9, top))
    k.facade("facade_hall", (11, -9, 0), (11, 9, 0), (11, 9, top + 6), (11, -9, top + 6))
    k.facade("facade_hall", (-8, 9, top), (-8, -9, top), (11, -9, top + 6), (11, 9, top + 6), v0=top)
    if k.hi:
        for y in (-6, 0, 6):
            k.beam("steel", (-8.5, y, 0), (-8.5, y, top), 0.35)
            k.beam("steel", (-8.5, y, top + 0.2), (11, y, top + 6.3), 0.35)
        for i in range(1, 5):
            z = i * 3 * FLOOR
            for zz in (z - 0.9, z + 0.5):
                k.beam("steel", (-8.8, 9, zz), (-8.8, -9, zz), 0.28)
            for j in range(6):
                y = -9 + 3 * j
                k.beam("steel", (-8.8, y, z - 0.9 + 1.4 * (j % 2)), (-8.8, y + 3, z + 0.5 - 1.4 * (j % 2)), 0.16, sides=3)
    k.box("accent_warm", -8.35, -8.05, -9, 9, top - 0.15, top + 0.1, "e")
    # canopy blade
    k.prism("steel", [(-21, -11), (-7, -13), (-7, 13), (-21, 11)], 5.0, 5.4, floor=True)
    k.walls("accent_warm", offset([(-21, -11), (-7, -13), (-7, 13), (-21, 11)], 0.03), 5.12, 5.26)
    for y in (-9, 9):
        k.beam("steel", (-19.5, y, 0), (-19.5, y, 5), 0.4, sides=6 if k.hi else 4)
    k.lamp("warm", (-15, 0, 4.8), 5)
    with k.at(west(-15.55, 20, 62)):
        k.mark("ring", 6, "lamp_white")
    k.lamp("white", (-16, 20, 62), 6, (-1, 0, 0))


def campus_curve(k):
    """Sweeping convex arc that terraces down at one end, pinned by a taller glass drum."""
    cx, r, d, n = 118, 130, 18, 26
    span = math.radians(66)
    pt = lambda i, rad: (cx + rad * math.cos(math.pi + span * (i / n - 0.5)), rad * math.sin(math.pi + span * (i / n - 0.5)))
    # angle grows from +Y to -Y along the road face, so u runs left to right for the driver
    floors = [4, 4, 6, 6, 8, 8] + [10] * (n - 6)
    base, step = 2 * FLOOR, 1 if k.hi else 2
    arc = 2 * r * math.sin(span / n / 2)
    inner = 2 * (r - d) * math.sin(span / n / 2)
    for i in range(0, n, step):
        j = i + step
        a, b, c, e = pt(i, r), pt(j, r), pt(j, r - d), pt(i, r - d)
        top = floors[i] * FLOOR
        k.facade("facade_glass", (*a, base), (*b, base), (*b, top), (*a, top), u0=i * arc)
        k.facade("facade_glass", (*c, base), (*e, base), (*e, top), (*c, top), u0=(n - i) * inner)
        k.poly("roof", [(*q, top) for q in (a, b, c, e)])
        ga, gb, gc, ge = pt(i, r - 4), pt(j, r - 4), pt(j, r - d + 1), pt(i, r - d + 1)
        k.facade("facade_hall", (*ga, 0), (*gb, 0), (*gb, base), (*ga, base), u0=i * arc)
        k.facade("facade_hall", (*gc, 0), (*ge, 0), (*ge, base), (*gc, base), u0=i * inner)
        k.poly("concrete", [(*q, base) for q in (e, c, b, a)])
        for top_i, nxt, q0, q1 in ((top, floors[j] * FLOOR if j < n else base, b, c), (top, floors[i - 1] * FLOOR if i else base, e, a)):
            if nxt < top:
                k.facade("facade_glass", (*q0, nxt), (*q1, nxt), (*q1, top), (*q0, top))
        # continuous sunshade blades, the feature that makes the curve read
        for f in range(2, floors[i] + 1, 2):
            z, out = f * FLOOR, 1.1 if f < floors[i] else 0.6
            h = 0.28 if f < floors[i] else 1.3
            if not k.hi and f not in (2, floors[i]):
                continue
            oa, ob = pt(i, r + out), pt(j, r + out)
            k.poly("steel", [(*oa, z), (*ob, z), (*ob, z + h), (*oa, z + h)])
            k.poly("steel", [(*b, z), (*ob, z), (*oa, z), (*a, z)])
            k.poly("steel", [(*a, z + h), (*oa, z + h), (*ob, z + h), (*b, z + h)])
            if i == 0 or floors[i - 1] < f:
                k.poly("steel", [(*a, z), (*oa, z), (*oa, z + h), (*a, z + h)])
            if f == floors[i] and j < n and floors[j] > f:
                k.poly("steel", [(*ob, z), (*b, z), (*b, z + h), (*ob, z + h)])
            if f == floors[i]:
                k.poly("steel_dark", [(*b, z), (*a, z), (*a, z + h), (*b, z + h)])
                k.poly("accent_warm", [(*pt(i, r + 0.63), z + 0.2), (*pt(j, r + 0.63), z + 0.2), (*pt(j, r + 0.63), z + 0.4), (*pt(i, r + 0.63), z + 0.4)])
        if k.hi or i % 4 == 0:
            a1, b1 = pt(i, r - 1.2), pt(i + 0.35, r - 3.0)
            k.beam("steel", (*a1, 0), (*b1, base), 0.5, sides=6 if k.hi else 4)
        if k.hi and floors[i] == 10 and 9 < i < 23 and i % 3 == 1:
            m = pt(i, r - d / 2)
            k.chiller(m[0], m[1], top, 0.95)
    for i0, i1 in ((8, 10), (18, 21)):
        q = [pt(i0, r - 5), pt(i1, r - 5), pt(i1, r - d + 4), pt(i0, r - d + 4)]
        k.prism("steel_dark", q, 38, 42.5, cap="roof")
        if k.hi:
            k.ledge("steel", q, 42.1, 42.5, 0.4)
    # drum at the near end
    ox, oy = pt(n, r - d / 2)
    dr, m = 11.5, 20 if k.hi else 10
    drum = ngon(ox, oy, dr, m)
    k.skin("facade_hall", ngon(ox, oy, dr - 1.5, m), 0, base)
    k.cap("concrete", drum, base, down=True)
    k.skin("facade_glass", drum, base, 13 * FLOOR)
    for f in (2, 4, 6, 8, 10, 12) if k.hi else (2,):
        k.ledge("steel", drum, f * FLOOR, f * FLOOR + 0.28, 0.7)
    k.lathe(["steel", "steel", "accent_warm", "steel", "steel", "steel_dark"],
            [(dr, 49.4), (dr + 1.3, 49.7), (dr + 1.3, 50.1), (dr + 1.3, 50.35), (dr + 1.3, 51.4), (dr, 51.4), (dr, 49.6)], m, (ox, oy), cap1=True)
    k.lathe("steel_dark", [(5, 49.6), (5, 53.5)], 10, (ox, oy), cap1=True)
    k.mast(ox, oy, 53.5, 10, 0.22, 2)
    k.beacon(ox + 3, oy, 53.5, 0.55, 1.2)
    # entrance canopy at mid arc
    a = pt(14, r)
    k.prism("steel", [(a[0] - 9, a[1] - 9), (a[0] + 3, a[1] - 7), (a[0] + 3, a[1] + 7), (a[0] - 9, a[1] + 6)], 4.4, 4.75, floor=True)
    k.box("accent_warm", a[0] - 8.7, a[0] - 8.5, a[1] - 8, a[1] + 5, 4.25, 4.4, "t")
    for y in (-7.5, 4.8):
        k.beam("steel", (a[0] - 8, a[1] + y, 0), (a[0] - 8, a[1] + y, 4.4), 0.35)
    k.lamp("warm", (a[0] - 5, a[1], 4.1), 3)


def campus_atrium(k):
    """Terraced wings either side of a raked glass atrium that climbs a central tower."""
    for side in (1, -1):
        with k.at(Matrix.Scale(side, 4, (0, 1, 0))):
            for i in range(4):
                x0, z0, z1 = -21 + i * 5.2, i * 2 * FLOOR, (i + 1) * 2 * FLOOR
                y1 = 47 - i * 3.6
                p = rect(x0, 16, 12, y1)
                k.skin("facade_hall" if i == 0 else "facade_office", p, z0, z1)
                k.cap("roof", p, z1)
                # planter upstand along each terrace
                k.ledge("concrete", p, z1 - 0.7, z1 + 0.9, 0.5, over=False)
                k.walls("concrete", offset(p, -0.1)[::-1], z1, z1 + 0.9)
                k.add("concrete", [(*q, z1 + 0.9) for q in offset(p, -0.1) + offset(p, 0.5)], [(j, 4 + j, 4 + (j + 1) % 4, (j + 1) % 4) for j in range(4)])
                if k.hi:
                    k.fins("concrete", (x0, y1), (x0, 12), z0, z1 - 0.7, 6 if i else 5, 0.5, 0.5)
                    k.fins("concrete", (16, y1), (x0, y1), z0, z1 - 0.7, 6, 0.5, 0.5)
                    if i < 3:
                        for j in range(5):
                            y = 15 + j * 5.5
                            k.box("trim", x0 + 0.6, x0 + 1.5, y, y + 3.6, z1 + 0.2, z1 + 1.5 + 0.25 * (j % 2), "b")
                        k.box("accent_warm", x0 + 5.05, x0 + 5.18, 13, y1 - 5, z1 + 0.35, z1 + 0.5, "eb")
            k.penthouse(2, 13, 17, 30, 8 * FLOOR, 4.5)
            k.chiller(-1.5, 21, 8 * FLOOR + 0.1, 0.9)
    # tower behind the atrium
    core = notched(3, 21, -15, 15, 1.6)
    top = 13 * FLOOR
    k.skin("facade_glass", core, 0, top)
    k.parapet("steel", core, top, 1.6)
    k.line("accent_cyan", core, top + 0.9, 0.24, 0.22)
    if k.hi:
        k.fins("steel", core[9], core[10], 8 * FLOOR, top, 3.1, 0.5, 0.16)
        k.fins("steel", core[0], core[1], 8 * FLOOR, top, 3.1, 0.5, 0.16)
        k.fins("steel", core[6], core[7], 8 * FLOOR, top, 3.1, 0.5, 0.16)
    k.penthouse(7, 17, -9, 9, top, 5)
    # raked glass nave
    lo, hi_ = (-29, 1.2), (3.2, 11 * FLOOR)
    k.facade("facade_hall", (lo[0], 12, lo[1]), (lo[0], -12, lo[1]), (hi_[0], -12, hi_[1]), (hi_[0], 12, hi_[1]))
    k.box("concrete", lo[0] - 0.6, lo[0] + 0.4, -12.4, 12.4, 0, lo[1], "b")
    slope = lambda x: lo[1] + (x - lo[0]) / (hi_[0] - lo[0]) * (hi_[1] - lo[1])
    xs = [-28.6, -21, -15.8, -10.6, -5.4, 3]
    for a, b in zip(xs, xs[1:]):
        k.facade("facade_hall", (a, -12, 0), (b, -12, 0), (b, -12, slope(b)), (a, -12, slope(a)), u0=a)
        k.facade("facade_hall", (b, 12, 0), (a, 12, 0), (a, 12, slope(a)), (b, 12, slope(b)), u0=-b)
    dx, dz = Vector((hi_[0] - lo[0], hi_[1] - lo[1])).normalized()
    off = lambda x, h: (x - dz * h, slope(x) + dx * h)
    for y in ((-12, -7.2, -2.4, 2.4, 7.2, 12) if k.hi else (-12, 12)):
        a, b = off(lo[0], 0.35), off(hi_[0], 0.35)
        k.beam("steel", (a[0], y, a[1]), (b[0], y, b[1]), 0.4, 0.7)
    for i in range(1, 8) if k.hi else ():
        x, z = off(lo[0] + (hi_[0] - lo[0]) * i / 8, 0.2)
        k.beam("steel", (x, 12, z), (x, -12, z), 0.22)
    for y in (-12.05, 12.05):
        a, b = off(lo[0], 0.75), off(hi_[0], 0.75)
        k.beam("accent_warm", (a[0], y, a[1]), (b[0], y, b[1]), 0.16)
    # entrance portal cut into the toe of the glass
    k.box("steel_dark", -33, -24, -5, 5, 0, 4.6, "be")
    k.box("facade_hall", -33.05, -33, -4.2, 4.2, 0.1, 3.9, "eb")
    k.box("steel", -35.5, -30, -6.5, 6.5, 4.6, 5.0)
    k.box("accent_warm", -35.3, -35.1, -6, 6, 4.48, 4.6, "t")
    k.lamp("warm", (-34.5, 0, 4.4), 4)
    with k.at(west(2.3, 0, top - 3.6)):
        k.mark("corner", 4.6, "lamp_white")
    k.lamp("white", (2, 0, top - 3.6), 4.6, (-1, 0, 0))
    k.mast(15, 6, top + 5, 9, 0.2, 2)
    k.beacon(9, -7, top + 5, 0.5, 1.5)


def parking_deck(k):
    """Open garage: lit slabs, sloped inner ramp, helical ramp drum, glazed stair tower."""
    x0, x1, y0, y1, h = -17, 17, -36, 30, 3.4
    for lvl in range(4):
        z = lvl * h
        if lvl:
            k.box("concrete", x0, x1, y0, y1, z - 0.4, z)
        for a, b, c, d, skip in ((x0 - 0.2, x0, y0, y1, "b" * (not lvl)), (x1, x1 + 0.2, y0, y1, ""), (x0, x1, y0 - 0.2, y0, ""), (x0, x1, y1, y1 + 0.2, "")):
            if lvl or a > 0:
                k.box("concrete", a, b, c, d, max(0, z - 0.6), z + 1.0, skip)
        if lvl < 3:
            # continuous fluorescent rows on the slab soffit
            for x in (-14, -6.5, 6.5, 14) if k.hi else (-14, 14):
                n = 11 if k.hi else 1
                for i in range(n):
                    w = (y1 - y0) / n
                    a = y0 + w * (i + 0.5)
                    k.box("lamp_led", x - 0.1, x + 0.1, a - w * 0.28, a + w * 0.28, z + h - 0.52, z + h - 0.4, "t")
            for y in (-27, -9, 9, 25):
                k.lamp("led", (-14, y, z + h - 0.6), 1.2)
    ys = [y0 + 0.5 + (y1 - y0 - 1) * i / 7 for i in range(8)]
    for y in ys if k.hi else ys[::7]:
        for x in (x0 + 0.5, x1 - 0.5) + ((-5, 5) if k.hi else ()):
            k.box("concrete", x - 0.35, x + 0.35, y - 0.35, y + 0.35, 0, 3 * h, "bt")
    # inner ramps, visible through the open sides
    for lvl in range(3) if k.hi else ():
        z, s = lvl * h, 1 if lvl % 2 else -1
        a, b = (0, 22 * s, z), (0, -22 * s, z + h)
        k.beam("concrete", a, b, 8, 0.35, caps=True)
        for x in (-4, 4):
            k.beam("concrete", (x, a[1], z + 0.6), (x, b[1], z + h + 0.6), 0.2, 1.0, caps=True)
    # helix at the +Y end
    cy, n = 42.5, 16 if k.hi else 8
    k.lathe("concrete", [(3.2, 0), (3.2, 3 * h + 2.6)], n, (0, cy), cap1=True)
    turns = 3 * n
    for i in range(turns):
        t0, t1 = -math.pi / 2 + 2 * math.pi * i / n, -math.pi / 2 + 2 * math.pi * (i + 1) / n
        za, zb = 3 * h * i / turns, 3 * h * (i + 1) / turns
        P = lambda t, r, z: (r * math.cos(t), cy + r * math.sin(t), z)
        k.poly("concrete", [P(t0, 3.2, za), P(t0, 11, za), P(t1, 11, zb), P(t1, 3.2, zb)])
        k.poly("concrete", [P(t0, 3.2, max(za - 0.4, 0)), P(t1, 3.2, max(zb - 0.4, 0)), P(t1, 11, max(zb - 0.4, 0)), P(t0, 11, max(za - 0.4, 0))])
        k.poly("concrete", [P(t0, 11.2, max(za - 0.6, 0)), P(t1, 11.2, max(zb - 0.6, 0)), P(t1, 11.2, zb + 1.0), P(t0, 11.2, za + 1.0)])
        if k.hi:
            k.poly("concrete", [P(t1, 11, zb), P(t0, 11, za), P(t0, 11, za + 1.0), P(t1, 11, zb + 1.0)])
            k.poly("concrete", [P(t0, 11, za + 1), P(t0, 11.2, za + 1), P(t1, 11.2, zb + 1), P(t1, 11, zb + 1)])
            if i % 4 == 2 and i > 2:
                t, z = (t0 + t1) / 2, (za + zb) / 2 - 0.45
                k.beam("lamp_led", P(t - 0.1, 7, z), P(t + 0.1, 7, z), 0.2, 0.12, caps=True)
    for i in range(8 if k.hi else 4):
        t = 2 * math.pi * (i + 0.5) / (8 if k.hi else 4)
        k.beam("concrete", (10.6 * math.cos(t), cy + 10.6 * math.sin(t), 0), (10.6 * math.cos(t), cy + 10.6 * math.sin(t), 2.2 * h), 0.6)
    # stair and lift tower
    st = rect(-20.5, -14, -42, -35.6)
    top = 3 * h + 6.2
    k.skin("facade_hall", st, 0.3, top)
    k.prism("steel_dark", offset(st, 0.35), top, top + 0.5, floor=True)
    k.line("accent_warm", offset(st, 0.35), top + 0.14, 0.2, 0.03)
    if k.hi:
        for i in range(1, 5):
            k.ledge("steel_dark", st, i * h - 0.2, i * h + 0.2, 0.18)
        for p in st:
            k.box("steel_dark", p[0] - 0.2, p[0] + 0.2, p[1] - 0.2, p[1] + 0.2, 0, top, "bt")
    k.box("concrete", -14, -10, -42, -36.2, 0, 3 * h + 4, "b")
    # parking blade with a plain P
    k.box("steel_dark", -21.6, -21.2, -39.8, -37.6, 3, 3 * h + 5)
    with k.at(west(-21.65, -38.7, 3 * h + 3.2)):
        k.poly("lamp_blue", [(-1, -1.2, 0), (1, -1.2, 0), (1, 1.2, 0), (-1, 1.2, 0)])
        for r in ((-0.5, -0.25, -0.9, 0.9), (-0.25, 0.5, 0.65, 0.9), (-0.25, 0.5, -0.1, 0.15), (0.25, 0.5, 0.15, 0.65)):
            k.poly("lamp_white", [(r[0], r[2], 0.05), (r[1], r[2], 0.05), (r[1], r[3], 0.05), (r[0], r[3], 0.05)])
    k.lamp("blue", (-21.9, -38.7, 3 * h + 3.2), 2, (-1, 0, 0))
    # parked cars and roof lights
    rng = random.Random(4)
    if k.hi:
        for lvl in range(4):
            for i in range(20):
                if rng.random() < (0.5 if lvl < 3 else 0.35):
                    car(k, -14.1, -34 + i * 3.2, lvl * h, math.pi * rng.randint(0, 1), rng.choice(("paint_dark", "paint", "trim", "paint_dark")))
    for y in (-24, -3, 18):
        k.beam("steel_dark", (0, y, 3 * h), (0, y, 3 * h + 7), 0.22, sides=4)
        k.beam("steel_dark", (-1.6, y, 3 * h + 7), (1.6, y, 3 * h + 7), 0.16)
        for x in (-1.6, 1.6):
            k.box("lamp_led", x - 0.4, x + 0.4, y - 0.2, y + 0.2, 3 * h + 6.8, 3 * h + 6.92)
        k.lamp("led", (0, y, 3 * h + 6.8), 1.6)


# --- Industry -------------------------------------------------------------------------------------
def trailer(k, x, y, mat="trailer"):
    """Box trailer backed against a dock at x, nose toward -X."""
    k.box(mat, x - 14.6, x, y - 1.28, y + 1.28, 1.15, 4.05, "e")
    if k.hi:
        k.box("steel_dark", x - 14.4, x - 0.1, y - 0.5, y + 0.5, 0.9, 1.15, "t")
        for s in (-1, 1):
            k.box("steel", x - 14.62, x - 0.05, y + s * 1.3 - 0.03, y + s * 1.3 + 0.03, 1.1, 1.3, "e")
            k.box("steel_dark", x - 11.8, x - 11.6, y + s * 0.8 - 0.1, y + s * 0.8 + 0.1, 0, 1.0, "bt")
            for wx in (-3.4, -2.2):
                with k.at(frame((x + wx, y + s * 1.25, 0.52), (1, 0, 0), (0, 0, 1)) if s < 0 else frame((x + wx, y + s * 1.25, 0.52), (-1, 0, 0), (0, 0, 1))):
                    k.lathe("rubber", [(0.52, -0.5), (0.52, 0)], 8, cap0=True, cap1=True)
    else:
        k.box("trim", x - 4, x - 1.6, y - 1.2, y + 1.2, 0, 1.15, "bt")
    k.box("lamp_marker", x - 14.68, x - 14.6, y - 0.9, y + 0.9, 3.86, 3.95, "e")


def logistics_dock(k):
    """120 m cross-dock warehouse with a full run of lit doors facing the road."""
    x0, x1, h = -20, 24, 13
    p = rect(x0, x1, -60, 60)
    k.walls("concrete", p, 0, h - 3.4)
    k.skin("facade_hall", p, h - 3.4, h - 1.7)
    k.walls("steel", offset(p, 0.15), h - 1.7, h)
    k.cap("steel_dark", offset(p, 0.15), h - 1.7, down=True)
    k.parapet("steel_dark", offset(p, 0.15), h, 0.9)
    k.line("accent_cyan", offset(p, 0.15), h + 0.25, 0.2, 0.2)
    if k.hi:
        for a, b in ((p[3], p[0]), (p[0], p[1]), (p[2], p[3])):
            k.fins("concrete", a, b, 0, h - 1.7, 8.0, 0.35, 0.7)
        for i in range(9):
            k.box("steel", 2 + 7 * (i % 2), 5.4 + 7 * (i % 2), -50 + i * 12, -45.5 + i * 12, h, h + 1.8, "b")
        for i in range(12):
            k.box("glass", -12, -9, -54 + i * 9.4, -49 + i * 9.4, h, h + 0.6, "b")
    # office corner
    of = rect(-27, -8, -66, -46)
    k.skin("facade_glass", of, 0, 4 * FLOOR)
    k.parapet("steel", of, 4 * FLOOR, 1.1)
    k.line("accent_warm", of, 4 * FLOOR + 0.4, 0.22, 0.2)
    if k.hi:
        for f in (1, 2, 3):
            k.ledge("steel", of, f * FLOOR - 0.2, f * FLOOR + 0.2, 0.5)
        k.fins("steel", of[3], of[0], 0, 4 * FLOOR, 5, 0.35, 0.2)
        k.box("steel", -31, -27, -60, -52, 3.6, 3.9)
    k.box("steel_dark", -28.2, -27.2, -48.5, -46.5, 0, 4 * FLOOR + 5)
    with k.at(west(-28.25, -47.5, 4 * FLOOR + 3)):
        k.mark("corner", 1.7, "lamp_white")
    k.lamp("white", (-28.6, -47.5, 4 * FLOOR + 3), 1.8, (-1, 0, 0))
    # dock line
    k.box("concrete_dark", x0 - 0.5, x0, -43, 58, 0, 1.2, "be")
    doors = [-40 + i * 4.0 for i in range(25)]
    open_, taken = {1, 6, 7, 12, 17, 22}, {2, 3, 5, 9, 10, 13, 14, 18, 20, 23}
    for i, y in enumerate(doors):
        with k.at(west(x0, y, 1.2)):
            if i in open_:
                k.box("accent_warm", -1.35, 1.35, 0, 2.2, 0, 0.12, "b")
                k.box("steel", -1.35, 1.35, 2.2, 3, 0, 0.16, "b")
            else:
                k.poly("steel", [(-1.35, 0, 0.12), (1.35, 0, 0.12), (1.35, 3, 0.12), (-1.35, 3, 0.12)])
            if k.hi:
                k.box("rubber", -1.75, -1.35, 0, 3, 0, 0.6, "bs")
                k.box("rubber", 1.35, 1.75, 0, 3, 0, 0.6, "bs")
                k.box("rubber", -1.75, 1.75, 3, 3.5, 0, 0.75, "b")
                for s in (-1, 1):
                    k.box("hazard_yellow", s * 1.95 - 0.09, s * 1.95 + 0.09, -1.2, 0, 0.9, 1.08, "s")
            k.box("lamp_led", -0.35, 0.35, 4.35, 4.6, 0.05, 0.55, "b" if k.hi else "bnew")
            if i % 2 == 0:
                k.lamp("led", (0, 4.4, 0.6), 0.9)
        if i in taken:
            trailer(k, x0 - 0.7, y, "trailer" if i % 3 else "steel")
    # long canopy rail above the doors
    k.box("steel", x0 - 1.7, x0, -43, 58, 6.35, 6.6, "e")
    # drive-in ramp door and wall sign
    with k.at(west(x0 - 0.4, 30, 9.0)):
        k.mark("bars", 2.6, "lamp_white")
    k.lamp("white", (x0 - 0.8, 30, 9.0), 3, (-1, 0, 0))
    for y in (-60, 0, 60):
        k.beam("steel_dark", (x0 + 0.5, y, h), (x0 + 0.5, y, h + 4), 0.2)
        k.box("lamp_led", x0 - 0.9, x0 + 0.5, y - 0.3, y + 0.3, h + 3.9, h + 4.05)
        k.lamp("led", (x0 - 0.3, y, h + 3.8), 1)


def logistics_tanks(k):
    """Tank farm: domed storage tanks, spiral stairs, linking catwalks, process columns and a pipe rack."""
    tanks = [(-16, -34, 11, 15), (-14, -7, 11.5, 17), (-17, 21, 10, 13.5), (13, -22, 12, 16), (14, 8, 10.5, 19)]
    n = 20 if k.hi else 9
    for j, (x, y, r, h) in enumerate(tanks):
        mat = "steel" if j % 2 else "trailer"
        bands = [(0.3, 0.16), (0.8, 0.5)] if k.hi else [(0.8, 0.5)]
        shell = [q for f, t in bands for q in ((r, h * f), (r, h * f + t))]
        k.lathe([mat, "steel_dark"] * len(bands) + [mat, mat, mat], [(r, 0)] + shell + [(r, h), (r * 0.72, h + r * 0.16), (0, h + r * 0.24)], n, (x, y))
        if k.hi:
            # spiral stair hugging the shell
            a0 = math.pi * 0.72
            pts = [(x + (r + 0.6) * math.cos(a0 + t * 1.5), y + (r + 0.6) * math.sin(a0 + t * 1.5), h * t) for t in [i / 9 for i in range(10)]]
            k.path("steel_dark", pts, 1.0, 0.16)
            k.path("hazard_yellow", [((px - x) * 1.05 + x, (py - y) * 1.05 + y, pz + 1.1) for px, py, pz in pts], 0.09, sides=3)
            ring = ngon(x, y, r + 0.1, 12)
            k.rail([(*q, h) for q in ring + ring[:1]], 1.1, "steel_dark")
            k.lathe("steel_dark", [(0.9, h + r * 0.2), (0.9, h + r * 0.24 + 1.2)], 8, (x, y), cap1=True)
        lx, ly = x - r * 0.75, y - r * 0.66
        k.beam("steel_dark", (lx, ly, h), (lx, ly, h + 3), 0.14, sides=3)
        k.box("lamp_sodium", lx - 0.35, lx + 0.35, ly - 0.2, ly + 0.2, h + 3, h + 3.2)
        k.lamp("sodium", (lx, ly, h + 3), 0.8)
    # catwalks between tank tops
    for a, b in ((0, 1), (1, 2), (1, 3), (3, 4)):
        (xa, ya, ra, ha), (xb, yb, rb, hb) = tanks[a], tanks[b]
        d = (Vector((xb, yb)) - Vector((xa, ya))).normalized()
        p, q = (xa + d.x * ra, ya + d.y * ra, ha), (xb - d.x * rb, yb - d.y * rb, hb)
        k.beam("steel_dark", p, q, 1.3, 0.22)
        s = Vector((-d.y, d.x)) * 0.65
        for o in (s, -s):
            k.rail([(p[0] + o.x, p[1] + o.y, p[2]), (q[0] + o.x, q[1] + o.y, q[2])], 1.1, "hazard_yellow")
    # process columns
    for x, y, r, h in ((4, 30, 1.7, 30), (9, 33, 1.2, 24), (14, 29, 2.0, 21)):
        k.lathe("steel", [(r * 1.3, 0), (r, 2), (r, h - 1), (0, h + 0.4)], 12 if k.hi else 5, (x, y))
        for f in (0.35, 0.65, 0.93) if k.hi else ():
            k.lathe("steel_dark", [(r, h * f), (r + 1.1, h * f), (r + 1.1, h * f + 0.15), (r, h * f + 0.15)], 10, (x, y))
            ring = ngon(x, y, r + 1.05, 6)
            k.rail([(*q, h * f + 0.15) for q in ring + ring[:1]], 1.0, "hazard_yellow", posts=False)
        if k.hi:
            k.beam("steel_dark", (x - r - 0.3, y, 1), (x - r - 0.3, y, h), 0.45, 0.1)
            k.box("lamp_sodium", x - r - 1.3, x - r - 1.0, y - 0.2, y + 0.2, h * 0.65 + 2, h * 0.65 + 2.3)
        k.lamp("sodium", (x - r - 1.2, y, h * 0.65 + 2.1), 0.6)
    k.beacon(4, 30, 30.4, 0.5, 1.4)
    k.beam("steel", (4, 30, 27.5), (9, 33, 23), 0.5, sides=6 if k.hi else 4)
    # pipe rack along the road side
    for y in range(-46, 47, 11 if k.hi else 46):
        for x in (-32, -29):
            k.box("steel_rust", x - 0.18, x + 0.18, y - 0.18, y + 0.18, 0, 6.4, "b")
        for z in (4.2, 6.2):
            k.box("steel_rust", -32.4, -28.6, y - 0.15, y + 0.15, z, z + 0.3)
    for x, z, r, m in ((-31.6, 4.8, 0.55, "steel"), (-30.7, 4.75, 0.4, "steel_green"), (-29.7, 4.8, 0.55, "steel"), (-31.3, 6.8, 0.5, "steel"), (-30.0, 6.85, 0.7, "trailer")):
        k.beam(m, (x, -47, z), (x, 47, z), r, sides=5 if k.hi else 3, caps=k.hi)
    # containment wall
    p = rect(-27.5, 29, -48, 40)
    k.walls("concrete", offset(p, 0.3), 0, 1.5)
    k.walls("concrete", p[::-1], 0, 1.5)
    k.add("concrete", [(*q, 1.5) for q in p + offset(p, 0.3)], [(j, 4 + j, 4 + (j + 1) % 4, (j + 1) % 4) for j in range(4)])
    # pump house
    k.box("brick", 19, 27, 21, 34, 0, 5, "b")
    k.box("steel_dark", 18.6, 27.4, 20.6, 34.4, 5, 5.4)


def water_tower(k):
    """38 m watersphere: flared bell, slim stem, oblate tank."""
    n = 28 if k.hi else 16
    k.lathe("concrete", [(6.4, 0), (6.4, 0.4), (5.3, 0.4)], n)
    prof = [(5.4, 0.4), (4.6, 1.4), (3.4, 3.6), (2.5, 6.6), (2.0, 10.5), (1.85, 15), (1.85, 20.5), (2.3, 22.6), (3.6, 24.2)]
    shell = lambda d, e=1.0: (9.4 * e * math.cos(math.radians(d)), 30 + 7.0 * e * math.sin(math.radians(d)))
    lats = [(-56, 0), (-40, 0), (-26, 0), (-14, 0), (-5, 1), (-3, 0), (0, 1), (12, 0), (26, 0), (42, 0), (60, 0), (78, 0)]
    if not k.hi:
        prof, lats = prof[::2], [q for q in lats if q[0] not in (-40, -26, 12, 42)]
    skin = ["trailer"] * len(prof) + ["paint_dark" if dark else "trailer" for _, dark in lats[1:]] + ["trailer"]
    k.lathe(skin, prof + [shell(d) for d, _ in lats] + [(0, 37.1)], n)

    def wrap(x, y):
        # chart around the point on the bowl that faces the road
        rad, z = shell(17 + y * 7.0, 1.006)
        t = x / 9.0
        return -rad * math.cos(t), -rad * math.sin(t), z

    k.mark("ring", 5.0, "paint_dark", wrap)
    # maintenance gallery under the bowl, crown rail, hatch and antennas
    k.lathe("steel_dark", [(2.0, 21.4), (3.6, 21.4), (3.6, 21.55), (2.0, 21.55)], 14 if k.hi else 8)
    if k.hi:
        ring = ngon(0, 0, 3.55, 14)
        k.rail([(*q, 21.55) for q in ring + ring[:1]], 1.1, "steel")
        ring = ngon(0, 0, 2.6, 12)
        k.rail([(*q, 36.7) for q in ring + ring[:1]], 1.1, "steel")
        k.lathe("steel_dark", [(0.7, 36.9), (0.7, 37.5)], 8, (0.8, 0.6), cap1=True)
        for i in range(6):
            t = math.pi * i / 3 + 0.3
            x, y = 2.9 * math.cos(t), 2.9 * math.sin(t)
            k.beam("steel_dark", (x, y, 36.5), (x, y, 38), 0.12, sides=3)
            k.box("steel", x - 0.18, x + 0.18, y - 0.18, y + 0.18, 36.9, 38.0)
        k.box("steel_dark", -5.0, -4.6, -0.7, 0.7, 0.4, 2.6)
        for i in range(12):
            z = 7 + i * 1.2
            k.box("steel_dark", -2.75, -2.0, -0.28, 0.28, z, z + 0.08)
        for s in (-1, 1):
            k.beam("steel_dark", (-2.7, s * 0.28, 5.8), (-2.2, s * 0.28, 21.4), 0.08, sides=3)
    for i in range(4):
        t = math.pi / 4 + i * math.pi / 2
        x, y = 8.2 * math.cos(t), 8.2 * math.sin(t)
        k.box("steel_dark", x - 0.4, x + 0.4, y - 0.4, y + 0.4, 0, 0.7, "b")
        k.box("lamp_led", x - 0.28, x + 0.28, y - 0.28, y + 0.28, 0.7, 0.78, "b")
        k.lamp("led", (x, y, 0.9), 0.7, (-x, -y, 26))
    k.beacon(0, 0, 37.1, 0.45, 0.3)


# --- Tollway oasis --------------------------------------------------------------------------------
def oasis(k):
    """Glazed restaurant bridge over the whole tollway on raked piers."""
    x0, x1, z0, z1, w = -46, 34, 6.3, 12.8, 9.0
    cx = -6
    # boat-shaped girder: shallow keel, raked sides
    keel = [(-w + 3.2, z0), (w - 3.2, z0), (w + 0.6, z0 + 1.35), (w + 0.6, z0 + 1.75), (-w - 0.6, z0 + 1.75), (-w - 0.6, z0 + 1.35)]
    k.loft("concrete", [[(x, y, z) for y, z in keel] for x in (x0 + 0.5, x1 - 0.5)], True, True)
    f0 = z0 + 1.75
    n = 14
    xs = [x0 + 5 + (x1 - x0 - 10) * i / n for i in range(n + 1)]
    lean = 0.9
    for s in (-1, 1):
        a, b = (xs[0], s * w, f0), (xs[-1], s * w, f0)
        c, d = (xs[-1], s * (w + lean), z1), (xs[0], s * (w + lean), z1)
        k.facade("facade_hall", *((a, b, c, d) if s < 0 else (b, a, d, c)))
        for x in xs if k.hi else xs[::7]:
            k.beam("steel", (x, s * (w + 0.12), f0), (x, s * (w + lean + 0.12), z1), 0.22, 0.34, up=(1, 0, 0))
        if k.hi:
            k.beam("steel", (xs[0], s * (w + 0.55), f0 + 2.7), (xs[-1], s * (w + 0.55), f0 + 2.7), 0.16)
            # expressed diagonals make the wall read as a truss
            for i in range(0, n, 2):
                for j, (za, zb) in ((i, (f0, z1)), (i + 1, (z1, f0))):
                    ya, yb = (s * (w + 0.25 + lean * (z - f0) / (z1 - f0)) for z in (za, zb))
                    k.beam("steel", (xs[j], ya, za), (xs[j + 1], yb, zb), 0.2, sides=4)
        k.box("accent_warm", xs[0], xs[-1], s * (w + 0.62) - 0.06, s * (w + 0.62) + 0.06, z0 + 1.5, z0 + 1.68, "")
    # roof blade with a shallow upswept edge
    ro = [(-w - 3.4, z1 + 0.75), (-w - 1.2, z1), (w + 1.2, z1), (w + 3.4, z1 + 0.75), (w + 3.4, z1 + 1.0), (3.5, z1 + 1.3), (-3.5, z1 + 1.3), (-w - 3.4, z1 + 1.0)]
    k.loft(lambda r, i: "roof" if i in (4, 5, 6) else "steel", [[(x, y, z) for y, z in ro] for x in (x0 + 2, x1 - 2)], True, True)
    for s in (-1, 1):
        k.box("accent_warm", x0 + 2.2, x1 - 2.2, s * (w + 3.42) - 0.04, s * (w + 3.42) + 0.04, z1 + 0.8, z1 + 0.95)
        if k.hi:
            for x in xs[1:-1:2]:
                k.box("lamp_led", x - 0.5, x + 0.5, s * (w + 1.9) - 0.14, s * (w + 1.9) + 0.14, z1 + 0.12, z1 + 0.22, "t")
        for x in xs[1:-1:4]:
            k.lamp("warm", (x, s * (w + 1.2), z1 - 1.6), 4, (0, s, 0))
    # clerestory lantern and plant
    lan = rect(cx - 16, cx + 16, -3.2, 3.2)
    k.skin("facade_hall", lan, z1 + 1.2, z1 + 3.4)
    k.prism("steel", offset(lan, 1.1), z1 + 3.4, z1 + 3.75, floor=True)
    k.penthouse(cx - 32, cx - 21, -4, 4, z1 + 1.1, 2.6)
    k.chiller(cx + 22, 0, z1 + 1.1, 0.75)
    k.chiller(cx + 27.5, 0, z1 + 1.1, 0.75)
    # end pavilions with stairs down to the car parks
    for s, e in ((-1, x0), (1, x1)):
        a, b = sorted((e - s * 0.25, e - s * 5.4))
        pav = rect(a, b, -w - 1.6, w + 1.6)
        k.skin("facade_hall", pav, 0, z1 + 2.2)
        k.prism("steel_dark", offset(pav, 0.0), z1 + 2.2, z1 + 3.4, cap="roof")
        k.line("accent_warm", pav, z1 + 2.5, 0.2, 0.08)
        if k.hi:
            for z in (3.4, f0, z1):
                k.ledge("steel_dark", pav, z - 0.25, z + 0.25, 0.22)
            for q in pav:
                k.box("concrete", q[0] - 0.02 - 0.9 * (q[0] > a + 1), q[0] + 0.02 + 0.9 * (q[0] < b - 1), q[1] - 0.25 - 0.9 * (q[1] > 0), q[1] + 0.25 + 0.9 * (q[1] < 0), 0, z1 + 3.5, "b")
            for y in (-5.3, 0, 5.3):
                for x in (a - 0.12, b + 0.12):
                    k.box("steel_dark", x - 0.15, x + 0.15, y - 0.15, y + 0.15, 0, z1 + 2.2, "bt")
    # raked piers: a V in the median, single rakes at the shoulders
    for y in (-5.2, 5.2):
        for foot, tops in ((cx, (cx - 4.4, cx + 4.4)), (cx - 34.5, (cx - 30,)), (cx + 34.5, (cx + 30,))):
            for t in tops:
                lo, hi_ = [(foot - 0.55, y - 0.8), (foot + 0.55, y - 0.8), (foot + 0.55, y + 0.8), (foot - 0.55, y + 0.8)], [(t - 0.95, y - 1.3), (t + 0.95, y - 1.3), (t + 0.95, y + 1.3), (t - 0.95, y + 1.3)]
                k.prism("concrete", lo, 0, z0 + 0.05, top=hi_)
        k.box("concrete", cx - 1.6, cx + 1.6, y - 1.5, y + 1.5, 0, 0.9, "b")
        if k.hi:
            for x in (cx - 3, cx + 3):
                k.box("lamp_led", x - 0.4, x + 0.4, y - 0.2, y + 0.2, z0 - 0.1, z0 + 0.02)
    # roof sign board on a light frame, readable from both directions
    k.box("steel_dark", cx + 4.8, cx + 9.2, -0.18, 0.18, z1 + 4.4, z1 + 8.0)
    for s, fr in ((-1, south(cx + 7, -0.25, z1 + 6.2)), (1, north(cx + 7, 0.25, z1 + 6.2))):
        with k.at(fr):
            k.mark("bars", 3.0, "accent_warm")
            if k.hi:
                for x in (-1.6, 1.6):
                    k.beam("steel_dark", (x, -2.6, -0.2), (x, -1.7, -0.2), 0.2)
                    k.beam("steel_dark", (x, -2.6, 1.2), (x, -1.2, 0), 0.1)
        k.lamp("warm", (cx + 7, s * 0.5, z1 + 6.2), 3.4, (0, s, 0))


# --- O'Hare ---------------------------------------------------------------------------------------
def ohare_tower(k):
    """75 m control tower: fluted flared shaft, corbelled neck, outward-raked glass cab, radome."""
    n = 16 if k.hi else 8
    ph = math.pi / n
    shaft = [(4.6, 0), (3.9, 6), (3.3, 16), (3.0, 28), (3.0, 42), (3.4, 48), (4.5, 53), (6.3, 57)]
    k.lathe("concrete", shaft, n, phase=ph)
    if k.hi:
        # slender ribs carry the flare up to the ring beam
        for i in range(8):
            t = ph + 2 * math.pi * i / 8
            k.path("concrete", [((r + 0.12) * math.cos(t), (r + 0.12) * math.sin(t), z) for r, z in shaft], 0.55, 0.5)
        for z in range(8, 48, 4):
            r = 3.0 + max(0, 16 - z) * 0.045
            k.box("glass", -r - 0.12, -r + 0.3, -0.45, 0.45, z, z + 2.4, "e")
    # equipment drum
    k.lathe(["steel_dark", "steel", "steel", "steel", "steel"], [(6.3, 57), (7.2, 57.4), (7.2, 60.4), (7.0, 60.4), (7.0, 60.8), (6.0, 60.8)], n, phase=ph)
    k.lathe("accent_warm", [(7.24, 58.8), (7.24, 58.98)], n, phase=ph)

    def ring(z, r0, r1):
        k.lathe(["steel_dark", "steel", "steel_dark"], [(r0, z), (r1, z), (r1, z + 0.22), (r0, z + 0.22)], n, phase=ph)
        q = ngon(0, 0, r1 - 0.1, n, ph)
        k.rail([(*p, z + 0.22) for p in q + q[:1]], 1.15, "steel")

    ring(57.2, 6.5, 8.6)
    ring(61.0, 5.8, 8.4)
    k.lathe("steel_dark", [(5.6, 60.8), (5.6, 62.2)], n, phase=ph)
    # cab glass leans out about 15 degrees
    lo, hi_ = ngon(0, 0, 5.6, n, ph), ngon(0, 0, 6.8, n, ph)
    k.skin("facade_hall", lo, 62.2, 66.6, top=hi_, small=0.1)
    if k.hi:
        for a, b in zip(lo, hi_):
            k.beam("steel_dark", (*a, 62.2), (*b, 66.6), 0.16, sides=4)
    k.lathe(["steel_dark", "steel", "accent_cyan", "steel", "roof"], [(6.8, 66.6), (7.7, 66.8), (7.7, 67.1), (7.7, 67.25), (7.5, 67.7), (2.4, 68.3)], n, phase=ph, cap1=True)
    ring(68.0, 2.4, 5.2)
    # radome and mast farm
    m = 14 if k.hi else 8
    k.lathe("steel_dark", [(1.5, 68.2), (1.5, 69.4)], m, cap1=True)
    k.lathe("trailer", [(1.4, 69.4)] + [(2.2 * math.cos(a), 71 + 2.2 * math.sin(a)) for a in [math.radians(d) for d in ((-42, -20, 0, 20, 42, 66) if k.hi else (-42, 0, 42))]] + [(0, 73.2)], m)
    for i, (x, y, h) in enumerate(((3.6, 1.6, 6), (-2.8, 3.2, 5), (-1.6, -3.9, 6.6), (3.2, -2.8, 4.4))):
        k.beam("steel", (x, y, 68.2), (x, y, 68.2 + h), 0.14, sides=3)
        if k.hi:
            k.beam("steel", (x - 0.7, y, 68 + h * 0.8), (x + 0.7, y, 68 + h * 0.8), 0.08, sides=3)
            k.box("steel", x - 0.15, x + 0.15, y - 0.15, y + 0.15, 68 + h * 0.55, 68 + h * 0.8)
    k.beacon(0, 0, 73.2, 0.6, 0.9)
    k.beacon(-8.4, 0, 61.2, 0.35, 1.2)
    k.beacon(8.4, 0, 61.2, 0.35, 1.2)
    # base building
    b0 = chamfer(-15, 13, -20, 17, 3)
    k.skin("facade_office", b0, 0, 2 * FLOOR)
    k.parapet("concrete", b0, 2 * FLOOR, 1.0)
    b1 = chamfer(-8.5, 8.5, -9, 9, 2.4)
    k.skin("facade_glass", b1, 2 * FLOOR, 4 * FLOOR)
    k.parapet("steel", b1, 4 * FLOOR, 0.9)
    k.line("accent_warm", b1, 4 * FLOOR + 0.3, 0.2, 0.2)
    if k.hi:
        k.ledge("concrete", b0, FLOOR - 0.35, FLOOR + 0.35, 0.4)
        k.fins("concrete", b0[6], b0[7], 0, 2 * FLOOR, 5.0, 0.5, 0.5)
        k.fins("concrete", b0[0], b0[1], 0, 2 * FLOOR, 5.0, 0.5, 0.5)
        k.chiller(5, -14.5, 2 * FLOOR, 0.8)
        k.chiller(10, -14.5, 2 * FLOOR, 0.8)
        k.box("steel_dark", -2, 6, 11, 14.5, 2 * FLOOR, 2 * FLOOR + 2.4, "b")
    k.box("steel", -19, -14, -4, 4, 3.5, 3.8)
    k.box("accent_warm", -18.9, -18.7, -3.8, 3.8, 3.4, 3.5, "t")
    k.lamp("warm", (-17.5, 0, 3.3), 2)


def terminal_hall(k):
    """160 m vaulted glass concourse whose arch swells toward the middle, under exposed trusses."""
    bays, strips = 12, 14
    ys = [80 - 160 * i / bays for i in range(bays + 1)]
    size = lambda y: 1 + 0.26 * math.cos(math.pi * y / 190) ** 2
    arch = []
    for i in range(strips + 1):
        t = math.pi * i / strips
        arch.append((-20 * math.copysign(abs(math.cos(t)) ** 0.82, math.cos(t)), 16.5 * math.sin(t) ** 0.78 if 0 < i < strips else 0.0))
    P = lambda i, y, e=1.0: (arch[i][0] * size(y) * e, y, arch[i][1] * size(y) * e)
    run = [0.0]
    for a, b in zip(arch, arch[1:]):
        run.append(run[-1] + math.dist(a, b) * 1.15)
    step = 1 if k.hi else 2
    roofs = range(5, 9)
    for b in range(0, bays, step):
        ya, yb = ys[b], ys[b + step]
        for i in range(strips):
            q = (P(i, ya), P(i, yb), P(i + 1, yb), P(i + 1, ya))
            if i in roofs:
                k.poly("roof" if i in (5, 8) else "steel", q)
            elif i < strips // 2:
                k.facade("facade_hall", *q, u0=80 - ya, v0=run[i])
            else:
                # the far side comes down again: start from the lower edge so floors stay upright
                k.facade("facade_hall", *q[2:], *q[:2], u0=80 + yb, v0=run[strips - 1 - i])
        if k.hi:
            # standing seams and a rooflight monitor on the opaque crown
            m = [P(6, ya - 2, 1.0), P(6, yb + 2, 1.0), P(8, yb + 2, 1.0), P(8, ya - 2, 1.0)]
            k.facade("facade_hall", (-2.2, m[0][1], m[0][2] + 0.2), (-2.2, m[1][1], m[1][2] + 0.2), (-1.2, m[1][1], m[1][2] + 2.4), (-1.2, m[0][1], m[0][2] + 2.4))
            k.facade("facade_hall", (2.2, m[1][1], m[1][2] + 0.2), (2.2, m[0][1], m[0][2] + 0.2), (1.2, m[0][1], m[0][2] + 2.4), (1.2, m[1][1], m[1][2] + 2.4))
            k.poly("steel", [(-1.2, m[1][1], m[1][2] + 2.4), (1.2, m[1][1], m[1][2] + 2.4), (1.2, m[0][1], m[0][2] + 2.4), (-1.2, m[0][1], m[0][2] + 2.4)])
            for yy, zz, flip in ((m[1][1], m[1][2], 1), (m[0][1], m[0][2], -1)):
                k.poly("steel_dark", [(-2.2, yy, zz + 0.2), (2.2, yy, zz + 0.2), (1.2, yy, zz + 2.4), (-1.2, yy, zz + 2.4)][::flip])
    # exposed arched trusses
    for j, y in enumerate(ys):
        if not k.hi and j % 3:
            continue
        inner = [P(i, y, 1.012) for i in range(strips + 1)]
        outer = [P(i, y, 1.085) for i in range(strips + 1)]
        k.path("steel", outer if k.hi else outer[::2], 0.5, 0.42, up=(0, 1, 0))
        if k.hi:
            k.path("steel", inner, 0.36, 0.3, up=(0, 1, 0))
            for i in range(strips):
                k.beam("steel", inner[i] if i % 2 else outer[i], outer[i + 1] if i % 2 else inner[i + 1], 0.2, sides=3)
        for i in (0, -1):
            x = (inner[i][0] + outer[i][0]) / 2
            k.box("concrete", x - 1.6, x + 1.6, y - 0.9, y + 0.9, 0, 1.4, "b")
    # glazed gables
    for y, s in ((-80, -1), (80, 1)):
        pts = [P(i, y) for i in range(strips + 1)]
        for a, b in zip(pts, pts[1:]):
            if s < 0:
                k.facade("facade_hall", (a[0], y, 0), (b[0], y, 0), b, (a[0], y, max(a[2], 0.01)), u0=a[0] + 30)
            else:
                k.facade("facade_hall", (b[0], y, 0), (a[0], y, 0), (a[0], y, max(a[2], 0.01)), b if b[2] > 0 else (b[0], y, 0.01), u0=30 - b[0])
        if k.hi:
            for x in (-14, -7, 0, 7, 14):
                z = min(pts, key=lambda p: abs(p[0] - x))[2]
                k.beam("steel", (x, y + s * 0.3, 0), (x, y + s * 0.3, z - 0.2), 0.35)
            k.beam("steel", (-20.5, y + s * 0.4, 7), (20.5, y + s * 0.4, 7), 0.4)
    # kerbside canopy along the road face
    for a, b in ((-62, -22), (-18, 18), (22, 62)):
        k.add("steel", [(-41, a, 6.6), (-41, b, 6.6), (-27, b, 5.6), (-27, a, 5.6), (-41, a, 7.0), (-41, b, 7.0), (-27, b, 6.0), (-27, a, 6.0)],
              [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (0, 3, 7, 4), (1, 5, 6, 2), (2, 6, 7, 3)])
        k.box("accent_warm", -41.06, -41.0, a, b, 6.7, 6.88, "e")
        for i in range(4 if k.hi else 2):
            y = a + 4 + (b - a - 8) * i / (3 if k.hi else 1)
            k.beam("steel", (-34, y, 0), (-34, y, 3.6), 0.5, sides=6 if k.hi else 4)
            if k.hi:
                for dx in (-4, 4):
                    k.beam("steel", (-34, y, 3.4), (-34 + dx, y, 6.1 - dx * 0.07), 0.26)
                k.box("lamp_led", -38.4, -38, y + 1.5, y + 4.5, 6.28, 6.38, "t")
        k.lamp("warm", (-37, (a + b) / 2, 6), 6)
    k.beacon(0, 0, 16.5 * size(0) + 2.4, 0.5, 1)


def hangar(k):
    """Maintenance hangar with a bowstring roof, glowing door leaves and one bay open."""
    x0, x1, hw, eave = -32, 30, 46, 17
    n = 10
    arc = lambda y: eave + 9.0 * (1 - (y / hw) ** 2)
    ys = [hw - 2 * hw * i / n for i in range(n + 1)]
    for a, b in zip(ys, ys[1:]):
        k.poly("steel", [(x0 - 2, a, arc(a)), (x0 - 2, b, arc(b)), (x1, b, arc(b)), (x1, a, arc(a))])
        k.poly("steel_dark", [(x0 - 2, b, arc(b) - 0.8), (x0 - 2, a, arc(a) - 0.8), (x0, a, arc(a) - 0.8), (x0, b, arc(b) - 0.8)])
        k.poly("steel", [(x0 - 2, a, arc(a) - 0.8), (x0 - 2, b, arc(b) - 0.8), (x0 - 2, b, arc(b)), (x0 - 2, a, arc(a))])
        k.facade("facade_hall", (x0, a, eave - 0.2), (x0, b, eave - 0.2), (x0, b, max(arc(b) - 0.8, eave - 0.1)), (x0, a, max(arc(a) - 0.8, eave - 0.1)), u0=hw - a)
        k.poly("steel_dark", [(x1, b, 0), (x1, a, 0), (x1, a, arc(a)), (x1, b, arc(b))])
        k.poly("steel_dark", [(x1 - 0.3, a, 0), (x1 - 0.3, b, 0), (x1 - 0.3, b, arc(b) - 0.4), (x1 - 0.3, a, arc(a) - 0.4)])
        k.poly("steel_dark", [(x0, b, arc(b) - 0.5), (x0, a, arc(a) - 0.5), (x1, a, arc(a) - 0.5), (x1, b, arc(b) - 0.5)])
        if k.hi:
            za, zb = arc(a) - 0.8, arc(b) - 0.8
            k.beam("steel", (x0 - 1, a, eave), (x0 - 1, a, za), 0.3)
            k.beam("steel", (x0 - 1, a, eave if a > 0 else za), (x0 - 1, b, zb if a > 0 else eave), 0.22)
        k.poly("steel_dark", [(x0 + 0.3, b, eave - 0.2), (x0 + 0.3, a, eave - 0.2), (x0 + 0.3, a, arc(a) - 0.5), (x0 + 0.3, b, arc(b) - 0.5)])
    if k.hi:
        for x in (-20, -7, 6, 19):
            k.path("steel_dark", [(x, y, arc(y) + 0.25) for y in ys], 0.5, 0.5)
        for i in range(5):
            k.lathe(["steel", "steel", "steel_dark"], [(1.1, arc(0) - 0.4), (1.1, arc(0) + 1.4), (1.7, arc(0) + 1.5), (0, arc(0) + 2.3)], 8, (-24 + i * 11.5, 0))
    k.beam("steel", (x0 - 1, hw, eave), (x0 - 1, -hw, eave), 1.2, 1.2)
    k.box("accent_warm", x0 - 1.72, x0 - 1.62, -hw, hw, eave - 0.1, eave + 0.12, "e")
    # side walls with buttress frames
    for y, s in ((-hw, -1), (hw, 1)):
        k.box("steel", x0, x1, min(y, y - s), max(y, y - s), 0, 7, "b")
        a, b = (x0, y, 7), (x1, y, 7)
        c, d = (x1, y, eave - 3), (x0, y, eave - 3)
        k.facade("facade_hall", *((a, b, c, d) if s < 0 else (b, a, d, c)))
        k.box("steel", x0, x1, min(y, y - s), max(y, y - s), eave - 3, eave)
        q = [(x0, y - s * 0.4, 7), (x1, y - s * 0.4, 7), (x1, y - s * 0.4, eave - 3), (x0, y - s * 0.4, eave - 3)]
        k.poly("steel_dark", q[::s])
        k.box("steel_dark", x0 - 0.3, x0 + 0.7, y - 0.7, y + 0.7, 0, eave, "bt")
        for i in range(8 if k.hi else 0):
            x = x0 + 1 + (x1 - x0 - 2) * i / 7
            for o in (-0.2, 0.2):
                k.poly("steel_dark", [(x + o, y + s * 3, 0), (x + o, y, 0), (x + o, y, eave), (x + o, y + s * 0.6, eave)][::s if o < 0 else -s])
            k.beam("steel_dark", (x, y + s * 2.8, 0), (x, y + s * 0.4, eave), 0.5)
    # door leaves on staggered tracks; the bay between y = -8 and 22 stands open
    leaves = [(46, 34, 0), (34, 22, 1), (-8, -20, 1), (-20, -33, 0), (-33, -46, 1)]
    for a, b, t in leaves + [(35, 23, 2), (-9, -21, 2)]:
        x = x0 + 0.6 + t * 0.9
        k.facade("facade_hall", (x, a, 4.6), (x, b, 4.6), (x, b, 14.2), (x, a, 14.2), u0=hw - a)
        for za, zb in ((0.1, 4.6), (14.2, eave - 0.6)):
            k.poly("steel", [(x, a, za), (x, b, za), (x, b, zb), (x, a, zb)])
        k.box("steel_dark", x, x + 0.5, b, a, 0.1, eave - 0.6, "w")
        if k.hi:
            for y in (a - 0.25, (a + b) / 2, b + 0.25):
                k.box("steel_dark", x - 0.25, x, y - 0.25, y + 0.25, 0.1, eave - 0.6, "eb")
            k.box("hazard_yellow", x - 0.04, x, b + 0.5, a - 0.5, 1.0, 1.35, "eb")
    # lit interior: floor, back wall, high bays and the nose of an airliner on jacks
    k.poly("concrete", [(x0, 24, 0.12), (x0, -10, 0.12), (x1 - 1, -10, 0.12), (x1 - 1, 24, 0.12)])
    k.facade("facade_hall", (8, 34, 0.2), (8, -20, 0.2), (8, -20, 11.4), (8, 34, 11.4))
    k.poly("steel", [(8, 34, 11.4), (8, -20, 11.4), (8, -20, 18), (8, 34, 18)])
    for x in (-25, -14, -3) if k.hi else (-20,):
        for y in (-4, 3.5, 11, 18.5) if k.hi else (7,):
            r = 0.6 if k.hi else 4
            k.box("lamp_led", x - 0.6, x + 0.6, y - r, y + r, 14.6, 14.75)
        k.beam("steel_dark", (x, 30, 15.2), (x, -16, 15.2), 0.5)
    for y in (-3, 7, 17):
        k.lamp("led", (-27, y, 14.4), 2.2)
    k.lamp("warm", (-31, 7, 8), 14, (-1, 0, 0))
    m = 18 if k.hi else 8
    with k.at(Matrix.Translation((-26, 7, 6.6)) @ Matrix.Rotation(-math.pi / 2, 4, "Y")):
        # local +Z points to -X, local +X up
        k.lathe("livery", [(3.0, -33), (3.0, -8.5), (2.85, -6), (2.4, -3.4), (1.7, -1.5), (0.9, -0.35), (0, 0.05)], m)
        if k.hi:
            for t in (-0.62, -0.2, 0.2, 0.62):
                k.loft("glass", [[((r_ + 0.06) * math.cos(t + o), (r_ + 0.06) * math.sin(t + o), zz) for o in (-0.18, 0.18)] for r_, zz in ((2.42, -3.5), (1.86, -1.9))], closed=False)
    for s in (-1, 1):
        w = [(-9, 7 + s * 2.5, 5.0), (-0.5, 7 + s * 14, 6.6), (3.5, 7 + s * 14, 6.6), (4, 7 + s * 2.5, 5.0)]
        k.poly("livery", w[::-s])
        k.poly("livery", [(x, y, z - 0.6) for x, y, z in w][::s])
        k.poly("chrome", [(*w[0][:2], w[0][2] - 0.6), (*w[1][:2], w[1][2] - 0.6), w[1], w[0]][::-s])
        if k.hi:
            k.beam("hazard_yellow", (-17, 7 + s * 2.6, 0), (-17, 7 + s * 0.6, 3.9), 0.3)
            k.rail([(-22, 7 + s * 4.6, 5), (-9, 7 + s * 4.6, 5)], 1.1, "hazard_yellow")
            k.box("steel_dark", -22, -9, 6.6 + s * 4.6, 7.4 + s * 4.6, 4.8, 5.0)
            for x in (-21, -10):
                k.beam("hazard_yellow", (x, 7 + s * 4.6, 0), (x, 7 + s * 4.6, 4.8), 0.2)
    # office annex on the approach side
    an = rect(-26, 10, -58, -49.2)
    k.skin("facade_office", an, 0, 3 * FLOOR)
    k.parapet("concrete", an, 3 * FLOOR, 1.0)
    if k.hi:
        k.ledge("concrete", an, 2 * FLOOR - 0.35, 2 * FLOOR + 0.35, 0.4)
        k.chiller(-14, -53.5, 3 * FLOOR, 0.8)
        k.chiller(-8, -53.5, 3 * FLOOR, 0.8)
    for y in (-hw, 0, hw):
        k.beacon(x0, y, arc(y), 0.5, 0.8)
    for y in (-40, -14, 28, 40):
        k.box("lamp_led", x0 - 2.6, x0 - 1.7, y - 0.4, y + 0.4, eave + 0.9, eave + 1.15)
        k.lamp("led", (x0 - 2.2, y, eave + 0.8), 0.9)


# --- Aircraft -------------------------------------------------------------------------------------
AIRFOIL = [(1.0, 0.0), (0.72, 0.30), (0.45, 0.52), (0.22, 0.55), (0.06, 0.33), (0.0, 0.0),
           (0.05, -0.26), (0.2, -0.42), (0.42, -0.42), (0.66, -0.2), (0.86, -0.02)]


def foil(x, lead, trail, z, t, twist=0.0):
    """Wing section at span x between leading and trailing edge y, counter-clockwise seen from +X."""
    c = lead - trail
    return [(x, lead - f * c, z + h * t * c - twist * f * c) for f, h in reversed(AIRFOIL)]


def jetliner(k):
    """64 m twin-engine wide-body freighter in landing configuration. Main gear touches the origin."""
    n, zc = 32, 5.75
    st = [(-31.2, 0.28, 1.95), (-29.6, 0.72, 1.86), (-27, 1.28, 1.5), (-23.5, 1.95, 1.02), (-19.5, 2.55, 0.52), (-15, 2.95, 0.14), (-11, 3.1, 0),
          (-2, 3.1, 0), (8, 3.1, 0), (17, 3.1, 0), (23.2, 3.1, 0), (25.4, 3.02, -0.03), (27.4, 2.84, -0.09), (28.7, 2.55, -0.2), (29.4, 2.34, -0.29), (30.1, 2.1, -0.4),
          (31.3, 1.6, -0.62), (32.1, 1.08, -0.78), (32.55, 0.58, -0.86), (32.72, 0.2, -0.88)]
    ang = [2 * math.pi * (i + 0.5) / n for i in range(n)]
    rings = [[(-r * math.cos(a), y, zc + dz + r * 1.03 * math.sin(a)) for a in ang] for y, r, dz in st]

    def coat(r, i):
        a = math.degrees(2 * math.pi * (i + 1) / n) % 360
        y = (st[r][0] + st[min(r + 1, len(st) - 1)][0]) / 2
        side = a if a <= 90 else 180 - a
        if 28.7 < y < 30.1 and 28 < side < (58 if y < 29.4 else 91):
            return "glass"
        return "paint_dark" if y < -19.5 else "livery"

    k.loft(coat, rings, True, True)
    # cockpit posts, cheat line, main-deck cargo door outline
    for s in (-1, 1):
        k.path("paint_dark", [(s * 3.09, y, zc - 0.5) for y in (-15, 0, 24)], 0.06, 0.4)
        for y in (24.6, -13):
            k.box("steel_dark", s * 3.02 - 0.09, s * 3.02 + 0.09, y - 0.5, y + 0.5, zc - 0.35, zc - 0.28)
    door = [(-13.5, -0.3), (-13.5, 1.9), (-9.6, 1.9), (-9.6, -0.3), (-13.5, -0.3)]
    door = [(-math.sqrt(3.12 ** 2 - (dz / 1.03) ** 2), y, zc + dz) for y, dz in door]
    for a, b in zip(door, door[1:]):
        k.beam("steel_dark", a, b, 0.07, caps=True)
    # windscreen posts
    for t in (28, 45, 62, 90, 118, 135, 152):
        c, d = math.cos(math.radians(t)), math.sin(math.radians(t))
        k.beam("livery", (2.57 * c, 28.65, zc - 0.2 + 2.63 * d), (2.12 * c, 30.15, zc - 0.4 + 2.17 * d), 0.13, 0.1, caps=True)
    # wing-body fairing
    fair = []
    for y, w, d in ((-10, 1.3, 0.2), (-7, 2.7, 0.55), (-2, 3.35, 0.85), (6, 3.45, 0.9), (11, 2.9, 0.6), (14, 1.4, 0.2)):
        fair.append([(-w * math.cos(a), y, zc - 2.05 - (d + 0.35) * math.sin(a) ** (0.7) * 1.25) if math.sin(a) >= 0 else (0, y, zc) for a in [math.pi - math.pi * i / 9 for i in range(10)]])
    k.loft("livery", fair, closed=False)
    wing = [(1.4, 12.6, -4.2, 3.75, 0.13), (3.2, 11.3, -4.1, 3.9, 0.125), (10.4, 6.2, -3.5, 4.72, 0.105), (18, 1.05, -6.1, 5.75, 0.1), (25.5, -4.0, -8.65, 6.95, 0.095), (29.4, -6.9, -10.2, 7.7, 0.09), (31.6, -9.6, -11.5, 8.15, 0.08)]
    lead = lambda x: next(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) for a, b in zip(wing, wing[1:]) if a[0] <= x <= b[0])
    trail = lambda x: next(a[2] + (b[2] - a[2]) * (x - a[0]) / (b[0] - a[0]) for a, b in zip(wing, wing[1:]) if a[0] <= x <= b[0])
    zat = lambda x: next(a[3] + (b[3] - a[3]) * (x - a[0]) / (b[0] - a[0]) for a, b in zip(wing, wing[1:]) if a[0] <= x <= b[0])
    for s in (1, -1):
        with k.at(Matrix.Scale(s, 4, (1, 0, 0))):
            m = len(AIRFOIL)
            # polished leading edge, painted box, darker control surfaces
            k.loft(lambda r, i: "chrome" if i in (4, 5) and r < 5 else ("steel" if i in (9, 10) else "livery"), [foil(*w) for w in wing], cap1=True)
            # deployed slotted flaps
            for xa, xb, ca, cb in ((3.5, 9.4, 3.3, 2.6), (11.0, 21.5, 2.5, 1.5)):
                for frac, drop, dz, dy in ((1.0, 0.55, -0.25, 0.25), (0.45, 0.95, -1.5, -2.35)):
                    a = []
                    for x, c in ((xa, ca), (xb, cb)):
                        sc = c / 3.0
                        a.append(foil(x, trail(x) + (0.35 + dy) * sc, trail(x) + (0.35 + dy) * sc - c * frac * 0.85, zat(x) - 0.12 + dz * sc, 0.12, drop))
                    k.loft("steel", a, True, True)
            # leading-edge slats, drooped forward
            for xa, xb in ((3.9, 8.6), (11.2, 19.6), (19.9, 28.2)):
                a = []
                for x in (xa, xb):
                    c = 0.14 * (lead(x) - trail(x)) + 0.35
                    y, z = lead(x) + 0.42, zat(x) - 0.34
                    a.append([(x, y - c, z + 0.42), (x, y - c * 0.45, z + 0.38), (x, y, z), (x, y - 0.1, z - 0.14), (x, y - c * 0.5, z + 0.2)][::-1])
                k.loft("chrome", a, True, True)
            # flap-track fairings
            for x, ln in ((5.6, 5.6), (12.4, 5.0), (16.2, 4.4), (20.4, 3.8)):
                y, z = trail(x), zat(x)
                sec = []
                for f, r in ((0, 0.05), (0.2, 0.3), (0.55, 0.36), (0.85, 0.2), (1, 0.03)):
                    yy = y + ln * 0.62 - ln * f
                    sec.append([(x + r * math.cos(a), yy, z - 0.38 - 0.62 * f * f + r * 1.5 * math.sin(a)) for a in [2 * math.pi * i / 7 for i in range(7)]])
                k.loft("livery", sec, True, True)
            # nacelle, fan and exhaust, revolved about an axis pointing forward
            ex, ez = 9.7, 2.78
            with k.at(Matrix.Translation((ex, 0, ez)) @ Matrix.Rotation(-math.pi / 2, 4, "X") @ Matrix.Scale(1, 4)):
                q = 24
                k.lathe(["steel", "paint_dark", "paint_dark", "paint_dark", "livery", "chrome", "chrome", "chrome", "steel_dark", "steel_dark"],
                        [(1.28, 4.6), (1.42, 4.6), (1.72, 6.4), (1.93, 8.4), (1.95, 9.8), (1.84, 11.3), (1.7, 11.72), (1.58, 11.74), (1.5, 11.45), (1.46, 10.9), (1.5, 9.9)], q)
                k.lathe("steel_dark", [(1.28, 4.6), (1.2, 6.2), (0.92, 6.2)][::-1], q)
                k.lathe(["trim", "steel", "steel", "steel_dark"], [(0.05, 2.5), (0.5, 3.5), (0.72, 3.6), (0.95, 5.0), (0.92, 6.2)], 14)
                k.cap("trim", ngon(0, 0, 1.5, q), 9.9)
                for i in range(18):
                    t = 2 * math.pi * i / 18
                    c, d = math.cos(t), math.sin(t)
                    c1, d1 = math.cos(t + 0.24), math.sin(t + 0.24)
                    k.poly("steel", [(0.42 * c, 0.42 * d, 10.1), (1.46 * c1, 1.46 * d1, 9.95), (1.46 * math.cos(t + 0.44), 1.46 * math.sin(t + 0.44), 10.2), (0.42 * math.cos(t + 0.3), 0.42 * math.sin(t + 0.3), 10.3)])
                k.lathe("paint_dark", [(0.46, 10.05), (0.36, 10.55), (0.16, 10.9), (0, 11.0)], 10)
            z = zat(ex)
            k.loft("livery", [[(ex + w, y, zz) for w, y, zz in ((0, 10.9, ez + 1.72), (0.24, 9.4, ez + 1.95), (0.26, 5.2, z - 0.35), (0, 2.2, z - 0.5), (-0.26, 5.2, z - 0.35), (-0.24, 9.4, ez + 1.95))],
                              [(ex + w, y, zz) for w, y, zz in ((0, 10.4, ez + 1.95), (0.24, 8.4, ez + 2.35), (0.26, 5.0, z + 0.1), (0, 2.2, z - 0.1), (-0.26, 5.0, z + 0.1), (-0.24, 8.4, ez + 2.35))]][::-1], True, True)
            # six-wheel main bogie, trucks tilted toes-up
            gx = 5.4
            k.beam("steel", (gx, 0.2, 1.1), (gx - 0.2, 0.7, 4.0), 0.5, sides=8)
            k.beam("chrome", (gx, 0.2, 0.75), (gx, 0.3, 1.8), 0.34, sides=6)
            k.beam("steel", (gx - 0.1, 0.5, 2.6), (gx - 2.0, 1.8, 3.9), 0.24, sides=5)
            k.beam("steel", (gx - 0.1, 0.5, 2.4), (gx - 0.1, 3.4, 3.7), 0.22, sides=5)
            k.beam("steel_dark", (gx, -1.75, 0.6), (gx, 1.75, 0.82), 0.34, 0.4, caps=True)
            k.box("livery", gx + 0.75, gx + 0.83, -1.1, 1.7, 1.9, 3.75)
            for y, wz in ((-1.5, 0.62), (0, 0.72), (1.5, 0.82)):
                k.beam("steel_dark", (gx - 0.7, y, wz), (gx + 0.7, y, wz), 0.2, sides=5)
                for side in (-1, 1):
                    with k.at(frame((gx + side * 0.92, y, wz), (0, side, 0), (0, 0, 1))):
                        k.lathe(["rubber", "rubber", "rubber", "rim", "rim"], [(0.5, -0.24), (0.62, -0.17), (0.62, 0.17), (0.5, 0.24), (0.3, 0.2), (0, 0.1)], 12, cap0=True)
            # tailplane
            k.loft(lambda r, i: "chrome" if i in (4, 5) else "livery", [foil(0.6, -20.6, -27.6, 7.25, 0.1), foil(1.6, -21.3, -27.7, 7.35, 0.1), foil(10.6, -28.0, -30.6, 8.3, 0.09)], cap1=True)
            # landing lights in the wing root, nav lights and strobes at the raked tips
            for x in (3.75, 4.55):
                y = lead(x) + 0.55
                with k.at(frame((x, y, zat(x) - 0.12), (-1, 0, 0), (0, 0, 1))):
                    k.lathe(["steel", "lamp_white"], [(0.34, -0.5), (0.32, 0.0), (0, 0.06)], 10, cap0=True)
            k.lamp("white", (4.15, lead(4.15) + 0.7, zat(4.15) - 0.12), 1.3, (0, 1, 0))
            k.box("lamp_green" if s > 0 else "lamp_red", 31.0, 31.55, -9.25, -8.85, 8.02, 8.18)
            k.lamp("green" if s > 0 else "red", (31.4, -9.0, 8.1), 0.5)
            k.box("lamp_strobe", 31.45, 31.75, -11.3, -10.9, 8.08, 8.22)
            k.lamp("strobe", (31.6, -11.1, 8.15), 0.7)
    # fin with an abstract lit emblem from the logo lights
    fin = [(0, -18.4, -28.4, 8.55, 0.0), (0, -20.2, -28.7, 9.5, 0.1), (0, -28.2, -31.6, 18.6, 0.09)]
    m = Matrix(((0, 0, 1, 0), (0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 0, 1)))
    with k.at(m):
        k.loft(lambda r, i: "chrome" if i in (4, 5) else "paint_dark", [foil(z, a, b, 0, 0.1) for _, a, b, z, _ in fin], cap1=True)
    for s in (-1, 1):
        for y, w in ((-25.2, 0.95), (-26.9, 0.28)):
            q = [(s * 0.5, y - w, 11.6), (s * 0.5, y + w, 11.6), (s * 0.45, y + w - 1.9, 14.6), (s * 0.45, y - w - 1.9, 14.6)]
            k.poly("livery", q if s > 0 else q[::-1])
    # nose gear
    k.beam("steel", (0, 25.6, 0.6), (0, 25.2, 3.4), 0.3, sides=8)
    k.beam("steel", (0, 25.5, 1.6), (0, 23.6, 3.1), 0.18, sides=5)
    for s in (-1, 1):
        with k.at(frame((s * 0.34, 25.6, 0.5), (0, s, 0), (0, 0, 1))):
            k.lathe(["rubber", "rubber", "rubber", "rim"], [(0.42, -0.17), (0.5, -0.1), (0.5, 0.1), (0.42, 0.17), (0, 0.08)], 12, cap0=True)
        k.box("livery", s * 0.62 - 0.03, s * 0.62 + 0.03, 24.0, 26.2, 1.75, 2.95)
        with k.at(frame((s * 0.3, 25.85, 1.75), (-1, 0, 0), (0, 0, 1))):
            k.lathe(["steel", "lamp_white"], [(0.2, -0.2), (0.2, 0.0), (0, 0.04)], 8, cap0=True)
    k.lamp("white", (0, 26.0, 1.75), 0.8, (0, 1, 0))
    # anti-collision beacons, tail light, blade aerials
    k.lathe("lamp_red", [(0.22, 8.9), (0.18, 9.1), (0, 9.2)], 6, (0, 2))
    k.lamp("red", (0, 2, 9.15), 0.5)
    k.lathe("lamp_red", [(0.24, 2.0), (0.2, 1.8), (0, 1.7)][::-1], 6, (0, 8))
    k.lamp("red", (0, 8, 1.75), 0.5)
    k.lathe("lamp_white", [(0.16, 7.6), (0.12, 7.72), (0, 7.8)], 6, (0, -31.25))
    k.lamp("white", (0, -31.4, 7.7), 0.4, (0, -1, 0))
    for y, z in ((15, 8.85), (-6, 8.85), (18, 2.1), (-13, 2.3)):
        k.box("livery", -0.04, 0.04, y - 0.25, y + 0.25, z, z + 0.6)


def approach_lights(k):
    """One approach-light bar on a lattice trestle, lamps toward -Y, strobe above."""
    h, hw = 8.4, 7.0
    legs = [(sx * 2.1, sy * 1.3) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    at = lambda i, z: (legs[i][0] * (1 - 0.32 * z / h), legs[i][1] * (1 - 0.32 * z / h), z)
    for x, y in legs:
        k.box("concrete", x - 0.45, x + 0.45, y - 0.45, y + 0.45, 0, 0.45, "b")
    lv = [0.4, 3.0, 5.6, h]
    for i in range(4):
        k.beam("steel", at(i, 0.4), at(i, h), 0.18, sides=4)
        j = (i + 1) % 4
        for a, b in zip(lv, lv[1:]) if k.hi else ((0.4, h),):
            k.beam("steel", at(i, a), at(j, b), 0.09, sides=3)
            k.beam("steel", at(j, a), at(i, b), 0.09, sides=3)
            k.beam("steel", at(i, b), at(j, b), 0.1, sides=3)
    # lamp bar: a shallow box truss with a grated walkway behind it
    for y, z in ((-0.7, h), (0.7, h), (-0.7, h + 0.75)):
        k.beam("steel", (-hw, y, z), (hw, y, z), 0.12, caps=True)
    n = 14 if k.hi else 4
    for i in range(n):
        a, b = -hw + 2 * hw * i / n, -hw + 2 * hw * (i + 1) / n
        k.beam("steel", (a, -0.7, h + 0.75 * (i % 2)), (b, -0.7, h + 0.75 * (1 - i % 2)), 0.07, sides=3)
        if k.hi:
            k.beam("steel", (a, -0.7 + 1.4 * (i % 2), h), (b, 0.7 - 1.4 * (i % 2), h), 0.07, sides=3)
    k.box("steel_dark", -hw, hw, -0.45, 0.7, h + 0.06, h + 0.12)
    k.rail([(-hw + 2 * hw * i / 6, 0.7, h + 0.1) for i in range(7)], 1.1, "hazard_yellow")
    for i in range(5):
        x = -6 + 3 * i
        k.beam("steel_dark", (x, -0.75, h + 0.7), (x, -0.75, h + 1.25), 0.1, sides=3)
        with k.at(frame((x, -1.0, h + 1.45), (1, 0, 0), (0, 0, 1))):
            m = 10 if k.hi else 6
            k.lathe(["steel_dark", "steel_dark", "hazard_yellow", "lamp_white"], [(0.08, -0.55), (0.26, -0.3), (0.3, 0.02), (0.27, 0.02), (0, 0.06)], m, cap0=True)
        k.lamp("white", (x, -1.1, h + 1.45), 0.6, (0, -1, 0))
    k.beam("steel", (0, 0.2, h), (0, 0.2, h + 3.2), 0.16, sides=4)
    if k.hi:
        k.beam("steel", (-1, 0.5, h + 0.1), (0, 0.2, h + 2.4), 0.07, sides=3)
        k.beam("steel", (1, 0.5, h + 0.1), (0, 0.2, h + 2.4), 0.07, sides=3)
        k.box("steel_dark", -0.8, -0.1, 0.35, 0.65, h + 0.4, h + 1.4)
        for s in (-0.24, 0.24):
            k.beam("steel_dark", (2.35 + s, 0.4, 0.2), (1.62 + s, 0.4, h + 1.0), 0.06, sides=3)
        for i in range(14):
            t = (i + 0.5) / 14
            k.beam("steel_dark", (2.35 - 0.73 * t - 0.24, 0.4, 0.2 + (h + 0.8) * t), (2.35 - 0.73 * t + 0.24, 0.4, 0.2 + (h + 0.8) * t), 0.05, sides=3)
    k.box("steel_dark", -0.4, 0.4, -0.05, 0.4, h + 3.0, h + 3.7)
    k.box("lamp_strobe", -0.3, 0.3, -0.12, -0.05, h + 3.1, h + 3.6, "n")
    k.lamp("strobe", (0, -0.2, h + 3.35), 0.9, (0, -1, 0))
    k.box("lamp_red", -hw - 0.1, -hw + 0.1, -0.1, 0.1, h + 0.85, h + 1.1)
    k.box("lamp_red", hw - 0.1, hw + 0.1, -0.1, 0.1, h + 0.85, h + 1.1)


# --- Kennedy neighbourhoods -----------------------------------------------------------------------
def brick_wall(k, a, b, z1, bay, base=5.2, pier=1.0, shop=True):
    """Loft wall a->b: shop base, pilasters, belt courses and a corbelled cornice around facade bays."""
    a, b = Vector(a), Vector(b)
    w = (b - a).length
    e = (b - a).normalized()
    n = max(1, round(w / bay))
    u = (e.x, e.y, 0)
    with k.at(frame((a.x, a.y, 0), u, (0, 0, 1))):
        # local x runs along the wall, y is height, z points out
        k.facade("facade_hall" if shop else "facade_loft", (0, 0.6, 0), (w, 0.6, 0), (w, base, 0), (0, base, 0))
        k.poly("concrete", [(0, 0, 0.05), (w, 0, 0.05), (w, 0.6, 0.05), (0, 0.6, 0.05)])
        k.facade("facade_loft", (0, base, 0), (w, base, 0), (w, z1, 0), (0, z1, 0))
        for i in range(n + 1) if k.hi else (0, n):
            x = min(max(w * i / n, pier / 2), w - pier / 2)
            k.box("brick", x - pier / 2, x + pier / 2, 0, z1, 0, 0.45, "bs")
            if k.hi:
                k.box("concrete", x - pier / 2 - 0.12, x + pier / 2 + 0.12, base - 0.5, base + 0.3, 0, 0.6, "b")
        k.box("concrete", 0, w, base - 0.25, base + 0.15, 0, 0.35, "b")
        k.box("brick", 0, w, z1 - 1.1, z1 + 1.1, 0, 0.55, "b")
        k.box("concrete", 0, w, z1 + 0.35, z1 + 0.8, 0, 1.0, "b")
        if k.hi:
            c = n * 3
            for i in range(c):
                x = w * (i + 0.5) / c
                k.box("brick", x - 0.35, x + 0.35, z1 - 0.35, z1 + 0.35, 0.5, 0.85, "bn")


def fire_escape(k, x, y, floors, z0, h, w=6.0):
    """Zigzag iron fire escape on a -X wall, platforms centred on y."""
    if not k.hi:
        for f in range(floors):
            k.box("steel_dark", x - 1.3, x, y - w / 2, y + w / 2, z0 + f * h, z0 + f * h + 0.15, "e")
        return
    for f in range(floors):
        z = z0 + f * h
        k.box("steel_dark", x - 1.3, x, y - w / 2, y + w / 2, z, z + 0.1, "e")
        k.rail([(x, y + w / 2, z), (x - 1.25, y + w / 2, z), (x - 1.25, y - w / 2, z), (x, y - w / 2, z)], 1.0, "steel_dark")
        for s in (-1, 1):
            k.beam("steel_dark", (x - 1.2, y + s * w / 2 * 0.95, z), (x, y + s * w / 2 * 0.95, z - 1.2), 0.1, sides=3)
        if f < floors - 1:
            s = 1 if f % 2 else -1
            for d in (0.35, 0.95):
                k.beam("steel_dark", (x - d, y - s * w * 0.36, z + 0.1), (x - d, y + s * w * 0.36, z + h), 0.09, 0.22)
            for i in range(1, 6):
                t = i / 6
                yy = y - s * w * 0.36 + s * w * 0.72 * t
                k.box("steel_dark", x - 0.95, x - 0.35, yy - 0.12, yy + 0.12, z + h * t, z + h * t + 0.04, "ew")
    k.beam("steel_dark", (x - 1.0, y - w * 0.3, z0), (x - 1.0, y - w * 0.3, z0 - 2.4), 0.4, 0.06)


def roof_sign(k, x, y, z, w, h, text, mat, kind):
    """Rooftop sign on an angle-iron frame facing -X."""
    n = 5 if k.hi else 1
    for i in range(n + 1):
        yy = y - w / 2 + w * i / n
        k.beam("steel_rust", (x, yy, z), (x, yy, z + h), 0.18, sides=3)
        k.beam("steel_rust", (x + 3, yy, z), (x, yy, z + h * 0.75), 0.14, sides=3)
        if k.hi and i < n:
            k.beam("steel_rust", (x, yy, z + 1.4), (x, yy + w / n, z + h), 0.1, sides=3)
    for f in (0.3, 0.98) if not k.hi else (0.3, 0.64, 0.98):
        k.beam("steel_rust", (x, y - w / 2, z + h * f), (x, y + w / 2, z + h * f), 0.16, sides=3)
    s = min(h * 0.62, w / (len(text) * 0.86))
    with k.at(west(x - 0.2, y, z + h * 0.64)):
        k.word(text, s, mat)
    k.lamp(kind, (x - 0.4, y, z + h * 0.64), len(text) * s * 0.6, (-1, 0, 0))


def loft_block(k):
    """Six-storey brick warehouse with fire escapes, water tanks and a rooftop sign frame."""
    x0, x1, y0, y1, h = -11, 11, -30, 30, 24.2
    c = rect(x0, x1, y0, y1)
    for i in range(4):
        brick_wall(k, c[i], c[(i + 1) % 4], h, 6.0 if i % 2 else 5.5, shop=i == 3)
    k.cap("roof", c, h + 0.7)
    k.walls("brick", c[::-1], h + 0.7, h + 1.1)
    # taller head house at one end
    hh = rect(-11, 3, 17, 30)
    k.skin("facade_loft", hh, h + 0.8, h + 8.4)
    k.ledge("concrete", hh, h + 7.7, h + 8.2, 0.5)
    k.prism("brick", hh, h + 8.4, h + 9.3, cap="roof")
    if k.hi:
        for p in hh:
            k.box("brick", p[0] - 0.5, p[0] + 0.5, p[1] - 0.5, p[1] + 0.5, h + 0.8, h + 9.9, "b")
        k.box("brick", 4, 9, -3, 2, h + 0.7, h + 4.2, "b")
        k.box("steel_dark", 3.8, 9.2, -3.2, 2.2, h + 4.2, h + 4.45)
        for y in (-24, -17.5):
            k.box("glass", 2, 7, y, y + 4, h + 0.7, h + 2.0, "b")
            k.box("steel_dark", 1.8, 7.2, y - 0.2, y + 4.2, h + 0.7, h + 1.1, "b")
        for x, y in ((9.2, 12), (9.2, 15)):
            k.box("brick", x - 0.7, x + 0.7, y - 0.7, y + 0.7, h, h + 5, "b")
    k.tank(-4, 23.5, h + 9.2, 1.15)
    k.tank(3, 9, h + 0.7, 0.95)
    fire_escape(k, x0 - 0.45, 3, 5, 5.6, 3.8)
    fire_escape(k, x0 - 0.45, -21, 5, 5.6, 3.8, 5.0)
    roof_sign(k, -8.6, -12, h + 0.7, 19, 6.4, "LOFTS", "accent_warm", "warm")
    # loading canopy and wall lamps
    for y in (-9, 15):
        k.box("steel_dark", x0 - 3, x0 - 0.4, y - 4, y + 4, 4.3, 4.55)
        if k.hi:
            for s in (-3.6, 3.6):
                k.beam("steel_dark", (x0 - 2.9, y + s, 4.5), (x0 - 0.4, y + s, 6.6), 0.07, sides=3)
        k.box("lamp_sodium", x0 - 1.8, x0 - 1.4, y - 0.4, y + 0.4, 4.18, 4.3, "t")
        k.lamp("sodium", (x0 - 1.6, y, 4.1), 0.8)


def loft_corner(k):
    """Seven-storey flatiron loft with a chamfered prow, clock bay and tank."""
    h = 28
    c = [(-14, -14), (-9.5, -20), (13, -20), (13, 20), (-14, 20)]
    for i in range(5):
        brick_wall(k, c[i], c[(i + 1) % 5], h, 5.0, shop=i in (0, 1, 4))
    k.cap("roof", c, h + 0.7)
    k.walls("brick", c[::-1], h + 0.7, h + 1.1)
    # corner turret over the prow
    m, r = 10 if k.hi else 8, 4.6
    cx, cy = -9.6, -15
    t = ngon(cx, cy, r, m, math.pi / m)
    k.walls("brick", t, h + 0.6, h + 2)
    k.skin("facade_loft", t, h + 2, h + 7.2, small=0.5)
    k.ledge("concrete", t, h + 7.0, h + 7.7, 0.7)
    k.ledge("concrete", t, h + 1.6, h + 2.1, 0.35)
    k.lathe(["steel_green", "steel_green", "steel_green", "steel"], [(r + 0.3, h + 7.7), (r * 0.72, h + 10.6), (r * 0.3, h + 13.4), (0.12, h + 15.4), (0, h + 19)], m, (cx, cy), phase=math.pi / m)
    k.line("accent_warm", t, h + 7.3, 0.2, 0.74)
    # clock on the prow
    q = Vector(c[0])
    e = (Vector(c[1]) - q).normalized()
    mid = (q + Vector(c[1])) / 2
    with k.at(frame((mid.x, mid.y, h - 3.6), (e.x, e.y, 0), (0, 0, 1))):
        s = 14 if k.hi else 8
        k.lathe(["concrete", "concrete", "accent_warm"], [(2.0, 0.4), (2.0, 0.95), (1.65, 1.0), (0, 1.0)], s)
        if k.hi:
            k.box("trim", -0.07, 0.07, -0.1, 1.3, 1.0, 1.08, "b")
            k.box("trim", -0.8, 0.1, -0.07, 0.07, 1.0, 1.08, "b")
        k.lamp("warm", (0, 0, 1.2), 3, (0, 0, 1))
    fire_escape(k, -14.45, 6, 6, 5.6, 3.8, 5.4)
    # north wing steps up
    w = rect(-6, 13, 8, 20)
    k.skin("facade_loft", w, h + 0.7, h + 8)
    k.prism("brick", offset(w, 0.12), h + 8, h + 9.2, cap="roof")
    k.ledge("concrete", w, h + 7.4, h + 8, 0.55)
    k.tank(3, 14, h + 9.2, 1.25)
    if k.hi:
        for a, b in ((w[0], w[1]), (w[3], w[0])):
            k.fins("brick", a, b, h + 0.7, h + 8, 4.8, 0.4, 0.9)
        k.box("brick", 6, 11, -6, 0, h + 0.7, h + 4, "b")
        k.box("steel_dark", 5.8, 11.2, -6.2, 0.2, h + 4, h + 4.3)
        k.box("brick", 9.8, 11.4, -15, -13.4, h + 0.7, h + 7, "b")
        k.box("concrete", 9.6, 11.6, -15.2, -13.2, h + 7, h + 7.4)
        k.chiller(3, -9, h + 0.8, 0.7)
    roof_sign(k, -10.5, 1.5, h + 0.7, 14, 5.6, "HOTEL", "accent_magenta", "magenta")
    k.beacon(3, 14, h + 9.2 + 11.6, 0.4)


def midrise_deco(k):
    """Setback tower with limestone piers, fluted shoulders and a lit lantern crown."""
    tiers = [((-17, 17, -14, 14), 0, 6 * FLOOR), ((-13, 13, -11, 11), 6 * FLOOR, 10 * FLOOR), ((-9.4, 9.4, -8, 8), 10 * FLOOR, 13 * FLOOR)]
    # broad side to the road
    for i, ((a, b, c, d), z0, z1) in enumerate(tiers):
        p = notched(c, d, a, b, 1.6)
        lo = z0 + (2 * FLOOR if i == 0 else 0)
        k.skin("facade_office", p, lo, z1, small_mat="concrete")
        if i == 0:
            k.skin("facade_hall", p, 0.7, lo, small_mat="concrete")
            k.walls("concrete", offset(p, 0.05), 0, 0.7)
            k.ledge("concrete", p, lo - 0.9, lo + 0.5, 0.75)
        for j in range(12):
            e0, e1 = p[j], p[(j + 1) % 12]
            if math.dist(e0, e1) > 3:
                step = 3.0 if k.hi else 100
                k.fins("concrete", e0, e1, lo if i else 0, z1 + 1.8, step, 0.75, 0.85, back=k.hi)
                if k.hi:
                    # flutes rise past the parapet as a serrated crest
                    k.fins("concrete", e0, e1, z1, z1 + 3.0, 6.0, 0.9, 0.5, ends=False, back=True)
        k.ledge("concrete", p, z1 - 0.5, z1 + 0.9, 0.4, under=k.hi)
        k.cap("roof", p, z1 + 0.3)
        if k.hi:
            k.walls("concrete", p[::-1], z1 + 0.3, z1 + 0.9)
        k.line("accent_warm", p, z1 + 1.0, 0.24, 0.1 if i == 2 else -0.6)
    # lantern
    z = 13 * FLOOR
    p = chamfer(-5.4, 5.4, -6, 6, 2.2)
    k.skin("facade_hall", p, z, z + 6.4, small=0.5)
    if k.hi:
        for q in p:
            k.box("concrete", q[0] - 0.45, q[0] + 0.45, q[1] - 0.45, q[1] + 0.45, z, z + 8.2, "b")
    k.ledge("concrete", p, z + 6.2, z + 7.2, 0.8)
    k.cap("roof", p, z + 7.2)
    k.line("accent_warm", p, z + 7.25, 0.28, 0.3)
    k.lathe(["concrete", "steel_green", "steel_green", "steel_green", "steel"], [(3.6, z + 7), (3.6, z + 9), (2.7, z + 11.4), (1.4, z + 13.2), (0.35, z + 14.4), (0, z + 24)], 8, phase=math.pi / 8)
    k.lamp("warm", (-7, 0, z + 5), 8, (-1, 0, 0))
    k.beacon(0, 0, z + 23.6, 0.45)
    # street canopy and setback plant
    k.box("steel_dark", -18.2, -14.5, -5, 5, 5.0, 5.7, "e")
    k.box("accent_warm", -18.28, -18.2, -4.8, 4.8, 5.2, 5.45, "e")
    k.lamp("warm", (-17, 0, 4.8), 4)
    if k.hi:
        k.chiller(6.5, 14.2, 6 * FLOOR + 0.3, 0.45)
        k.chiller(6.5, -14.2, 6 * FLOOR + 0.3, 0.45)


def arch_panel(k, mat, w, h, z=0.06, seg=6):
    """Round-headed window panel in the local XY plane, sill at y = 0."""
    seg = seg if k.hi else 2
    pts = [(-w / 2, 0, z), (w / 2, 0, z)] + [(w / 2 * math.cos(math.pi * i / seg), h - w / 2 + w / 2 * math.sin(math.pi * i / seg), z) for i in range(seg + 1)]
    k.poly(mat, pts)


def arch_trim(k, mat, w, h, d=0.3, t=0.4):
    """Raised surround for arch_panel."""
    if not k.hi:
        return
    r = w / 2
    line = [(-r, 0)] + [(r * math.cos(a), h - r + r * math.sin(a)) for a in [math.pi - math.pi * i / 6 for i in range(7)]] + [(r, 0)]
    out = [(-r - t, 0)] + [((r + t) * math.cos(a), h - r + (r + t) * math.sin(a)) for a in [math.pi - math.pi * i / 6 for i in range(7)]] + [(r + t, 0)]
    for a, b, c, e in zip(line, line[1:], out, out[1:]):
        k.poly(mat, [(*a, d), (*b, d), (*e, d), (*c, d)])
        k.poly(mat, [(*c, d), (*e, d), (*e, 0), (*c, 0)])
        k.poly(mat, [(*b, d), (*a, d), (*a, 0), (*b, 0)])
    for x0, x1 in ((-r - t, -r), (r, r + t)):
        k.poly(mat, [(x0, 0, 0), (x1, 0, 0), (x1, 0, d), (x0, 0, d)])


def church(k):
    """Twin-steeple Polish cathedral: baroque copper helmets, gabled front, nave and crossing dome."""
    hi = k.hi
    # nave with side aisles, front toward -X
    k.walls("brick", rect(-14, 34, -13, 13), 0, 11)
    k.walls("brick", rect(-14, 34, -8, 8), 11, 19)
    ridge = 27.5
    for s in (-1, 1):
        q = [(-14, s * 13.6, 10.7), (34, s * 13.6, 10.7), (34, s * 8, 14.2), (-14, s * 8, 14.2)]
        k.poly("steel_green", q if s < 0 else q[::-1])
        q = [(-14, s * 8.7, 18.6), (34, s * 8.7, 18.6), (34, 0, ridge), (-14, 0, ridge)]
        k.poly("roof", q if s < 0 else q[::-1])
        for i in range(6 if hi else 3):
            x = -10 + i * (7.6 if hi else 15.2)
            if 11 < x < 27:
                continue
            with k.at(south(x, -13, 3) if s < 0 else north(x, 13, 3)):
                arch_panel(k, "accent_warm" if i % 3 == 1 else "glass", 2.0, 5.6)
                arch_trim(k, "concrete", 2.0, 5.6)
            with k.at(south(x, -8, 14.6) if s < 0 else north(x, 8, 14.6)):
                arch_panel(k, "accent_warm" if i % 2 else "glass", 1.5, 3.2)
            if hi:
                k.box("brick", x + 2.9, x + 4.1, s * 13.9 - 0.9, s * 13.9 + 0.9, 0, 8.2, "b")
                k.poly("concrete", [(x + 2.9, s * 14.8, 8.2), (x + 4.1, s * 14.8, 8.2), (x + 4.1, s * 13, 10.4), (x + 2.9, s * 13, 10.4)][::-s])
    k.poly("brick", [(34, -8, 19), (34, 8, 19), (34, 0, ridge)])
    # transept and apse
    k.walls("brick", rect(13, 25, -17.5, 17.5), 0, 18)
    for s in (-1, 1):
        for x, e in ((12.6, 19), (25.4, 19)):
            q = [(x, s * 17.9, 17.7), (x, 0, 17.7), (19, 0, ridge - 0.5), (19, s * 17.9, 25.2)]
            k.poly("roof", q if (x > 19) != (s > 0) else q[::-1])
        q = [(13, s * 17.5, 18), (25, s * 17.5, 18), (19, s * 17.5, 25)]
        k.poly("brick", q if s < 0 else q[::-1])
        for x in (12.4, 25.6) if hi else ():
            k.beam("concrete", (x, s * 17.7, 17.6), (19, s * 17.7, 25.5), 0.6, 0.6)
        with k.at(south(19, -17.5, 6) if s < 0 else north(19, 17.5, 6)):
            arch_panel(k, "accent_warm", 3.4, 9)
            arch_trim(k, "concrete", 3.4, 9)
    k.lathe(["brick", "steel_green", "steel_green"], [(7, 0), (7, 15), (4, 19), (0, 21)], 12 if hi else 8, (34, 0))
    # crossing dome
    m = 16 if hi else 7
    k.lathe(["concrete", "concrete", "concrete", "steel_green", "steel_green", "steel_green", "steel_green"],
            [(6.4, 22), (6.4, 30.4), (7.1, 30.4), (7.1, 31.2), (6.3, 33.6), (4.8, 36.0), (2.6, 37.8), (1.3, 38.4)], m, (19, 0), phase=math.pi / m)
    k.lathe(["concrete", "steel_green", "steel_green"], [(1.3, 38.2), (1.3, 40.8), (1.7, 41), (0, 43.4)], 8 if hi else 5, (19, 0))
    for i in range(8) if hi else (3, 5):
        t = 2 * math.pi * i / 8
        e = (-math.sin(t), math.cos(t), 0)
        with k.at(frame((19 + 6.3 * math.cos(t), 6.3 * math.sin(t), 25.2), e, (0, 0, 1))):
            arch_panel(k, "accent_warm" if i % 2 else "glass", 1.3, 3.6, 0.04)
    cross(k, 19, 0, 43.2, 2.6)
    # west front between the towers
    f = -16
    k.box("brick", f, -13, -6, 6, 0, 24, "be")
    k.box("concrete", f - 0.6, -13, -6, 6, 9.4, 10.4, "e")
    k.box("concrete", f - 0.7, -13, -6, 6, 20.6, 21.6, "e")
    k.poly("brick", [(f, 6, 24), (f, -6, 24), (f, 0, 30.5)])
    k.poly("roof", [(f, -6, 24), (-10, -6, 24), (-10, 0, 30.5), (f, 0, 30.5)])
    k.poly("roof", [(-10, 6, 24), (f, 6, 24), (f, 0, 30.5), (-10, 0, 30.5)])
    if hi:
        for s in (-1, 1):
            k.beam("concrete", (f - 0.35, s * 6.4, 23.9), (f - 0.35, 0, 31), 0.9, 0.7)
    cross(k, f + 0.4, 0, 30.8, 2.4)
    for y, w, h in ((0, 3.0, 6.8), (-4, 1.9, 5), (4, 1.9, 5)):
        with k.at(west(f, y, 0.8)):
            arch_panel(k, "accent_warm" if y == 0 else "bark", w, h)
            arch_trim(k, "concrete", w, h, 0.5, 0.5)
    with k.at(west(f, 0, 15.6)):
        s = 16 if hi else 8
        k.lathe(["concrete", "concrete", "accent_warm"], [(3.0, 0), (3.0, 0.4), (2.4, 0.4), (0, 0.32)], s)
        if hi:
            for i in range(4):
                a = math.pi * i / 4
                k.beam("concrete", (2.5 * math.cos(a), 2.5 * math.sin(a), 0.42), (-2.5 * math.cos(a), -2.5 * math.sin(a), 0.42), 0.22, 0.16, up=(0, 0, 1))
            k.lathe("concrete", [(1.0, 0.34), (1.0, 0.5), (0.7, 0.5), (0.7, 0.34)], 8)
    if hi:
        for i in range(4):
            k.box("concrete", f - 1.2 - i * 0.9, f, -8 - i * 0.4, 8 + i * 0.4, 0, 0.8 - i * 0.2, "be")
    k.lamp("warm", (f - 1, 0, 5), 3, (-1, 0, 0))
    # steeples
    for s in (-1, 1):
        y, a = s * 10.2, 4.3
        cx = -13.2
        shaft = rect(cx - a, cx + a, y - a, y + a)
        k.walls("brick", shaft, 0, 33)
        k.cap("concrete", offset(shaft, 0.5), 33.2)
        for z in (9.4, 20.6, 32.2) if hi else (32.2,):
            k.ledge("concrete", shaft, z, z + 1.0, 0.55)
        if hi:
            for p in shaft:
                k.box("concrete", p[0] - 0.55, p[0] + 0.55, p[1] - 0.55, p[1] + 0.55, 0, 33, "bt")
        # belfry with open arches and clock faces
        b = 3.7
        bel = chamfer(cx - b, cx + b, y - b, y + b, 1.0)
        k.walls("brick", bel, 33, 42.6)
        k.ledge("concrete", bel, 42.0, 43.0, 0.9)
        k.cap("concrete", bel, 43.0)
        faces = [west(cx - b, y), south(cx, y - b), north(cx, y + b), frame((cx + b, y, 0), (0, 1, 0), (0, 0, 1))]
        for j, fr in enumerate(faces if hi else [faces[0], faces[1 if s < 0 else 2]]):
            with k.at(fr @ Matrix.Translation((0, 34.2, 0))):
                arch_panel(k, "accent_warm", 2.6, 6.2)
                arch_trim(k, "concrete", 2.6, 6.2, 0.4, 0.45)
                if hi:
                    for l in range(4):
                        k.box("bark", -1.3, 1.3, 0.3 + l * 1.25, 0.95 + l * 1.25, 0.05, 0.3, "b")
            if j < 3:
                with k.at(fr @ Matrix.Translation((0, 26.8, a - b))):
                    k.lathe(["concrete", "concrete", "accent_warm"][0 if hi else 1:], [(1.75, 0), (1.75, 0.35), (1.45, 0.35), (0, 0.33)][0 if hi else 1:], 12 if hi else 6)
                    if hi:
                        k.box("trim", -0.07, 0.07, -0.1, 1.15, 0.36, 0.42, "b")
                        k.box("trim", -0.1, 0.8, -0.07, 0.07, 0.36, 0.42, "b")
                if hi:
                    with k.at(fr @ Matrix.Translation((0, 12, a - b))):
                        arch_panel(k, "glass", 1.5, 6)
                        arch_trim(k, "concrete", 1.5, 6)
        if hi:
            for p in rect(cx - a + 0.2, cx + a - 0.2, y - a + 0.2, y + a - 0.2):
                k.lathe("concrete", [(0.5, 33), (0.5, 35), (0.75, 35.1), (0, 37.4)], 6, p)
        # onion helmet, open lantern, second onion, needle
        q = 12 if hi else 7
        helmet = [(4.5, 43), (4.3, 43.8), (4.45, 45.2), (3.9, 47.2), (2.6, 48.9), (1.6, 50.0), (1.45, 50.6)]
        k.lathe("steel_green", helmet if hi else helmet[::2], q, (cx, y), cap1=True, phase=math.pi / q)
        k.lathe(["concrete", "steel_green", "steel_green", "steel_green", "steel_green"], [(1.2, 50.4), (1.2, 53.6), (1.9, 53.7), (1.75, 55), (0.7, 56.6), (0.16, 58.6)], 8 if hi else 5, (cx, y), phase=math.pi / 8)
        if hi:
            for i in range(4):
                t = math.pi / 2 * i
                with k.at(frame((cx + 1.12 * math.cos(t), y + 1.12 * math.sin(t), 50.9), (-math.sin(t), math.cos(t), 0), (0, 0, 1))):
                    arch_panel(k, "accent_warm", 0.62, 2.3, 0.04, 4)
        cross(k, cx, y, 58.2, 3.4)
        if hi:
            k.box("steel_dark", cx - a - 3.4, cx - a - 2.8, y - 0.4, y + 0.4, 0, 0.6, "b")
        k.lamp("warm", (cx - a - 3, y, 0.8), 0.8, (0.3, 0, 1))
        k.lamp("warm", (cx - b - 0.4, y, 37), 2.4, (-1, 0, 0))
    k.beacon(-8.4, 10.2, 43, 0.35)


def cross(k, x, y, z, h):
    """Roof cross facing the road."""
    t, skip = h * 0.07, "" if k.hi else "bt"
    k.box("steel", x - t / 2, x + t / 2, y - t, y + t, z, z + h, skip)
    k.box("steel", x - t / 2, x + t / 2, y - h * 0.27, y + h * 0.27, z + h * 0.6, z + h * 0.6 + 2 * t, skip)


# --- Downtown -------------------------------------------------------------------------------------
def tall(k, poly, z0, z1, top=None, mat="facade_tower"):
    k.skin(mat, poly, z0, z1, top, small=3)


def crown_line(k, mat, poly, z, h=1.6, out=0.5):
    k.walls(mat, offset(poly, out), z, z + h)


def bundled(k, cx, cy):
    """Stepped black tower of nine square tubes with twin antennas, roof at 440 m."""
    w = 23.0
    hs = [[198, 356, 262], [440, 440, 356], [262, 356, 198]]
    H = lambda i, j: hs[j][i] if 0 <= i < 3 and 0 <= j < 3 else 0
    for j in range(3):
        for i in range(3):
            h = H(i, j)
            p = rect(cx + (i - 1.5) * w, cx + (i - 0.5) * w, cy + (j - 1.5) * w, cy + (j - 0.5) * w)
            k.cap("roof", p, h)
            for e, (di, dj) in enumerate(((0, -1), (1, 0), (0, 1), (-1, 0))):
                lo = H(i + di, j + dj)
                if lo >= h:
                    continue
                a, b = p[e], p[(e + 1) % 4]
                k.facade("facade_tower", (*a, lo), (*b, lo), (*b, h), (*a, h), u0=e * w)
                n = Vector((di, dj)) * 0.7
                # louvred plant floors belt the tubes
                for z0, z1 in ((110, 117), (188, 198), (252, 262), (346, 356), (424, 440)):
                    if lo <= z0 and z1 <= h:
                        q = [(a[0] + n.x, a[1] + n.y), (b[0] + n.x, b[1] + n.y)]
                        k.poly("steel_dark", [(*q[0], z0), (*q[1], z0), (*q[1], z1), (*q[0], z1)])
                        k.poly("steel_dark", [(*a, z0), (*b, z0), (*q[1], z0), (*q[0], z0)])
                        k.poly("steel_dark", [(*q[0], z1), (*q[1], z1), (*b, z1), (*a, z1)])
                k.fins("steel_dark", a, b, lo, h, 100, 0.9, 1.1)
            if h > 350:
                crown_line(k, "accent_warm" if h == 440 else "steel", p, h - 1.2, 1.8, 0.9)
    for x in (cx - 23, cx):
        k.lathe(["steel_dark", "trailer", "trailer", "steel", "steel", "steel"], [(5.5, 440), (5.5, 448), (2.4, 449), (2.0, 474), (1.3, 475), (1.0, 500), (0.3, 526)], 6, (x, cy))
        k.lathe("lamp_white", [(5.7, 444), (5.7, 445.6)], 6, (x, cy))
        k.beacon(x, cy, 526, 3.2)
        k.lathe("lamp_red", [(2.2, 475), (2.2, 477)], 6, (x, cy))
        k.lamp("red", (x, cy - 2, 476), 3)
    k.lamp("warm", (cx - w, cy - w / 2 - 1, 440), 14, (0, -1, 0))


def braced(k, cx, cy):
    """Tapering dark shaft with giant X braces, lit crown band and twin masts."""
    h, b, t = 334, (39, 25), (24, 15.5)
    at = lambda z: rect(cx - b[0] + (b[0] - t[0]) * z / h, cx + b[0] - (b[0] - t[0]) * z / h, cy - b[1] + (b[1] - t[1]) * z / h, cy + b[1] - (b[1] - t[1]) * z / h)
    k.skin("facade_tower", at(0), 0, h, top=at(h))
    k.cap("roof", at(h), h)
    zs = [4, 72, 138, 198, 252, 300, h - 14]
    for e in range(4):
        P = lambda z, s, o=0.9: tuple(offset(at(z), o)[(e + s) % 4]) + (z,)
        for s in (0, 1):
            k.beam("steel_dark", P(0, s, 0.2), P(h, s, 0.2), 4.4, 4.4)
        if e == 2:
            continue
        for a, c in zip(zs, zs[1:]):
            if a > 4:
                k.beam("steel", P(a, 0), P(a, 1), 1.4, 5.6)
            k.beam("steel", P(a, 0), P(c, 1), 1.4, 6.6)
            k.beam("steel", P(a, 1), P(c, 0), 1.4, 6.6)
    k.ledge("steel_dark", at(h - 14), h - 14, h - 8, 0.9)
    crown_line(k, "lamp_white", at(h - 5), h - 5.5, 2.0, 1.1)
    k.prism("steel_dark", rect(cx - 15, cx + 15, cy - 8, cy + 8), h, h + 9, cap="roof")
    for s, top in ((-1, 112), (1, 100)):
        k.lathe(["trailer", "steel", "trailer", "steel"], [(2.6, h + 9), (2.2, h + 40), (1.5, h + 41), (1.2, h + 72), (0.35, h + top)], 6, (cx + s * 9.5, cy))
        k.beacon(cx + s * 9.5, cy, h + top, 3)
    k.lamp("white", (cx, cy - 17, h - 4), 14, (0, -1, 0))


def white_slab(k, cx, cy):
    """Tall plain white shaft, all vertical piers."""
    p, h = notched(cx - 28, cx + 28, cy - 28, cy + 28, 3.4), 342
    tall(k, p, 0, h)
    for i in range(0, 12, 3):
        k.fins("concrete", p[i], p[i + 1], 0, h, 5.5, 1.6, 2.0)
    for i in range(12):
        a, b = p[i], p[(i + 1) % 12]
        if math.dist(a, b) < 4:
            k.poly("concrete", [(*q, z) for q, z in ((a, 0), (b, 0), (b, h), (a, h))])
    k.ledge("concrete", p, h - 9, h + 1.5, 1.7)
    k.cap("roof", p, h + 1.5)
    crown_line(k, "accent_warm", p, h - 11.2, 1.6, 1.0)
    k.prism("steel_dark", rect(cx - 16, cx + 16, cy - 16, cy + 16), h + 1.5, h + 9, cap="roof")
    k.beacon(cx - 26, cy - 26, h + 1.5, 2.6, 3)
    k.beacon(cx + 26, cy - 26, h + 1.5, 2.6, 3)


def corncob(k, cx, cy, h=179):
    """Round tower of petal balconies over an open spiral car park."""
    n, r = 12, 17.5
    lobe = [(cx + rr * math.cos(t), cy + rr * math.sin(t)) for i in range(n) for rr, t in ((r - 2.0, 2 * math.pi * i / n), (r + 0.9, 2 * math.pi * (i + 0.5) / n))]
    core = ngon(cx, cy, 13, 14)
    k.walls("concrete_dark", core, 0, 62)
    for i in range(6):
        z = 5 + i * 9.4
        k.lathe(["concrete_dark", "concrete", "concrete_dark"], [(12, z), (r, z), (r, z + 2.2), (12, z + 2.2)], 16, (cx, cy))
    k.lathe("accent_warm", [(13.2, 57), (13.2, 59.5)], 14, (cx, cy))
    k.cap("concrete", lobe, 64, down=True)
    k.skin("facade_tower", lobe, 64, h - 6, small=0.5)
    for i in range(6):
        z = 64 + i * (h - 72) / 5
        k.ledge("concrete", lobe, z, z + 2.2, 0.7, over=False)
    k.cap("concrete", lobe, h - 6.3 + 0.3)
    k.lathe(["concrete", "concrete", "lamp_white", "concrete"], [(8, h - 6), (8, h - 1), (8.3, h - 1), (8.3, h + 0.6), (8, h + 6)], 12, (cx, cy), cap1=True)
    k.beacon(cx, cy, h + 6, 2.4, 6)


def glass_spire(k, cx, cy):
    """Rounded glass tower with three asymmetric setbacks and a needle."""
    def pill(x0, x1, d):
        c = d * 0.42
        return chamfer(x0, x1, cy - d, cy + d, c)
    tiers = [(cx - 42, cx + 32, 19, 0, 66), (cx - 32, cx + 32, 18, 66, 140), (cx - 32, cx + 18, 17, 140, 232), (cx - 20, cx + 18, 16, 232, 346)]
    for x0, x1, d, z0, z1 in tiers:
        p = pill(x0, x1, d)
        k.skin("facade_tower", p, z0, z1, small=0.5)
        k.cap("roof", p, z1)
        k.ledge("steel", p, z1 - 5, z1 + 2.2, 0.9)
        crown_line(k, "accent_cyan", p, z1 - 6.6, 1.2, 0.9)
        for f in (0.33, 0.66):
            z = z0 + (z1 - z0) * f
            k.ledge("steel", p, z, z + 1.4, 0.8, under=False)
    p = ngon(cx - 1, cy, 11, 10)
    k.skin("facade_tower", p, 346, 366, small=0.5)
    k.cap("roof", p, 366)
    k.lathe(["steel", "steel", "lamp_white", "steel", "steel"], [(6, 366), (4.2, 372), (3.0, 373), (2.8, 377), (1.6, 400), (0.25, 424)], 8, (cx - 1, cy))
    k.beacon(cx - 1, cy, 423, 2.6)
    k.lamp("cyan", (cx, cy - 18, 341), 10, (0, -1, 0))


def lantern_tower(k, cx, cy, h=292):
    """Octagonal postmodern shaft under a glowing glass drum."""
    p = notched(cx - 23, cx + 23, cy - 21, cy + 21, 6)
    k.skin("facade_tower", p, 0, h * 0.8, small=3)
    k.ledge("concrete", p, h * 0.8 - 2, h * 0.8 + 2, 1.2)
    k.cap("roof", p, h * 0.8 + 2)
    q = chamfer(cx - 17, cx + 17, cy - 17, cy + 17, 7)
    k.skin("facade_tower", q, h * 0.8, h - 22)
    k.cap("roof", q, h - 22)
    k.fins("concrete", p[0], p[1], 0, h * 0.8, 7, 0.9, 1.8)
    for x, y in rect(cx - 13.5, cx + 13.5, cy - 13.5, cy + 13.5):
        k.lathe(["concrete", "accent_warm", "concrete"], [(4, h - 22), (4, h - 15), (4, h - 9), (3.2, h - 7)], 8, (x, y), cap1=True)
    k.skin("facade_hall", ngon(cx, cy, 11, 12), h - 22, h, small=0.5)
    k.lathe(["steel", "accent_warm", "steel"], [(11.6, h - 1), (11.6, h + 1), (11.6, h + 3), (10, h + 4)], 12, (cx, cy), cap1=True)
    k.beacon(cx, cy, h + 4, 2.6, 5)
    k.lamp("warm", (cx, cy - 12, h - 10), 20, (0, -1, 0))


def diamond(k, cx, cy, h=178):
    """Split shaft whose top is sliced into a tilted, light-edged diamond."""
    w = 21
    p = [(cx, cy - w * 1.25), (cx + w, cy), (cx, cy + w * 1.25), (cx - w, cy)]
    zt = lambda q: h - 44 * (1 - (q[1] - cy + w * 1.25) / (2.5 * w))
    for i, a in enumerate(p):
        b = p[(i + 1) % 4]
        k.facade("facade_tower", (*a, 0), (*b, 0), (*b, zt(b)), (*a, zt(a)), u0=i * 33)
        k.beam("lamp_white", (a[0], a[1], zt(a) + 0.4), (b[0], b[1], zt(b) + 0.4), 1.1)
    k.poly("glass", [(*q, zt(q)) for q in p])
    a, b = (p[0][0], p[0][1], zt(p[0]) + 0.5), (p[2][0], p[2][1], zt(p[2]) + 0.5)
    k.beam("steel", a, b, 1.6, 1.4)
    k.beacon(p[2][0], p[2][1], h, 2.4, 3)


def chevron_tower(k, cx, cy, h=300):
    """Stacked chevron gables stepping up to a spire."""
    p = rect(cx - 20, cx + 20, cy - 20, cy + 20)
    tall(k, p, 0, 208)
    for a, b in ((0, 1), (3, 0), (1, 2)):
        k.fins("concrete", p[a], p[b], 0, 208, 40, 1.0, 2.4)
    for i, (r, z, g) in enumerate(((20, 208, 24), (15, 220, 22), (10, 230, 22))):
        q = rect(cx - r, cx + r, cy - r, cy + r)
        for e in range(4):
            a, b = q[e], q[(e + 1) % 4]
            m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            k.poly("glass", [(*a, z), (*b, z), (*m, z + g)])
            k.poly("steel", [(*b, z), (cx, cy, z + g), (*m, z + g)])
            k.poly("steel", [(*m, z + g), (cx, cy, z + g), (*a, z)])
            if e in (0, 1, 3):
                o = Vector(((m[0] - cx), (m[1] - cy))).normalized() * 0.6
                for c in (a, b):
                    k.beam("lamp_white", (c[0] + o.x, c[1] + o.y, z), (m[0] + o.x, m[1] + o.y, z + g), 0.9, sides=3)
    k.lathe("steel", [(3, 246), (1.4, 262), (0.2, h)], 6, (cx, cy))
    k.beacon(cx, cy, h, 2.6)


def waves(k, cx, cy):
    """Three fused shafts of flared and tapered glass frusta, stepping in height."""
    for i, (x, h) in enumerate(((-29, 252), (0, 308), (29, 362))):
        m = round(h / 50)
        for j in range(m):
            a, b = (15.4, 12.6) if (i + j) % 2 else (12.6, 15.4)
            z0, z1 = h * j / m, h * (j + 1) / m
            R = lambda s: rect(cx + x - s, cx + x + s, cy - s * 1.15, cy + s * 1.15)
            k.skin("facade_tower", R(a), z0, z1, top=R(b), u0=i * 60)
        k.cap("roof", R(b), h)
        crown_line(k, "accent_cyan" if i == 2 else "steel", R(b), h - 0.6, 1.8, 0.4)
    k.beacon(cx + 29, cy, 363, 2.6, 3)


def four_lanterns(k, cx, cy, h=262):
    """Stone-piered tower with four lit corner lanterns, over a broad department-store base."""
    k.prism("concrete_dark", rect(cx - 34, cx + 34, cy - 24, cy + 24), 0, 40, cap="roof")
    p = rect(cx - 17, cx + 17, cy - 17, cy + 17)
    tall(k, p, 40, h - 34)
    k.fins("concrete", p[0], p[1], 40, h - 34, 11, 1.0, 2.4)
    k.fins("concrete", p[3], p[0], 40, h - 34, 11, 1.0, 2.4)
    k.ledge("concrete", p, h - 36, h - 32, 1.4)
    k.cap("roof", p, h - 32)
    for x, y in rect(cx - 12, cx + 12, cy - 12, cy + 12):
        q = rect(x - 4.4, x + 4.4, y - 4.4, y + 4.4)
        k.walls("concrete", q, h - 32, h - 21)
        k.walls("accent_warm", offset(q, -0.5), h - 21, h - 12)
        k.fins("concrete", q[0], q[1], h - 21, h - 12, 4.4, 0.4, 0.9)
        k.lathe(["concrete", "steel_green"], [(6.4, h - 12), (6.4, h - 10), (0, h)], 4, (x, y), phase=math.pi / 4)
    k.beacon(cx - 12, cy - 12, h, 2.2, 1)


def pyramid_tower(k, cx, cy, h=184):
    """Deco exchange block: stepped shoulders and a lit copper pyramid."""
    for w, d, z0, z1 in ((34, 24, 0, 70), (24, 20, 70, 118), (16, 16, 118, h - 32)):
        p = rect(cx - w, cx + w, cy - d, cy + d)
        tall(k, p, z0, z1)
        k.fins("concrete", p[0], p[1], z0, z1 + 3, 8, 1.0, 2.0)
        k.ledge("concrete", p, z1 - 1, z1 + 2, 0.8)
        k.cap("roof", p, z1 + 1)
    p = rect(cx - 15, cx + 15, cy - 15, cy + 15)
    crown_line(k, "accent_warm", p, h - 30, 1.6, 0.6)
    k.walls("steel_green", p, h - 32, h - 4, top=rect(cx - 1.4, cx + 1.4, cy - 1.4, cy + 1.4))
    k.lathe("steel", [(1.6, h - 5), (0, h + 8)], 5, (cx, cy))
    k.beacon(cx, cy, h + 7, 2.0)


def backdrop(k, kind, x, y, w, d, h, light):
    """One background tower. `kind` picks plan and crown, `light` the crown line material."""
    p = rect(x - w, x + w, y - d, y + d)
    if kind == "slab":
        tall(k, p, 0, h)
        k.ledge("steel_dark", p, h - 4, h + 1.5, 0.6)
        k.cap("roof", p, h + 1)
        k.prism("steel_dark", rect(x - w * 0.5, x + w * 0.45, y - d * 0.6, y + d * 0.6), h + 1, h + 8, cap="roof")
    elif kind == "ribbed":
        p = notched(x - w, x + w, y - d, y + d, 2.6)
        tall(k, p, 0, h)
        k.fins("concrete", p[0], p[1], 0, h + 3, 7.5, 1.1, 1.6)
        k.fins("concrete", p[9], p[10], 0, h + 3, 9, 1.1, 1.6)
        k.ledge("concrete", p, h - 2, h + 1, 0.6)
        k.cap("roof", p, h + 1)
        k.prism("steel_dark", rect(x - w * 0.6, x + w * 0.3, y - d * 0.5, y + d * 0.5), h + 1, h + 9, cap="roof")
    elif kind == "step":
        for f, z0, z1 in ((1, 0, 0.58), (0.76, 0.58, 0.84), (0.5, 0.84, 1)):
            q = rect(x - w * f, x + w * f, y - d * f, y + d * f)
            tall(k, q, h * z0, h * z1)
            k.ledge("concrete", q, h * z1 - 1.5, h * z1 + 1.5, 0.7)
            k.cap("roof", q, h * z1 + 1)
        p = q
        k.lathe("steel", [(1.2, h), (0.2, h * 1.12)], 5, (x, y))
    elif kind == "wedge":
        t = (h * 0.86, h * 0.86, h, h) if light != "accent_magenta" else (h, h * 0.84, h * 0.84, h)
        for i in range(4):
            a, b = p[i], p[(i + 1) % 4]
            k.facade("facade_tower", (*a, 0), (*b, 0), (*b, t[(i + 1) % 4]), (*a, t[i]), u0=i * 40)
        k.poly("glass", [(*q, z) for q, z in zip(p, t)])
        for i in (0, 1, 3):
            a, b = p[i], p[(i + 1) % 4]
            if light:
                k.beam(light, (*a, t[i] + 0.4), (*b, t[(i + 1) % 4] + 0.4), 0.9)
        k.beacon(x + w * 0.7, y + d * 0.7, h, 2.0, 3)
        return
    elif kind == "gable":
        tall(k, p, 0, h * 0.86)
        k.ledge("concrete", p, h * 0.86 - 1.5, h * 0.86 + 1, 0.9)
        k.walls("steel_green", p, h * 0.86, h, top=rect(x - w * 0.72, x + w * 0.72, y - 0.6, y + 0.6))
        k.cap("steel", rect(x - w * 0.72, x + w * 0.72, y - 0.6, y + 0.6), h)
    elif kind == "oct":
        p = chamfer(x - w, x + w, y - d, y + d, min(w, d) * 0.55)
        k.skin("facade_tower", p, 0, h, small=0.5)
        k.ledge("steel", p, h - 5, h + 2, 0.7)
        k.cap("roof", p, h + 1)
        k.prism("steel_dark", scaled(p, 0.5, c=(x, y)), h + 1, h + 10, cap="roof")
    elif kind == "round":
        p = ngon(x, y, w, 14)
        k.skin("facade_tower", p, 0, h, small=0.5)
        for f in (0.35, 0.7):
            k.ledge("steel_dark", p, h * f, h * f + 4, 0.5, under=False, over=False)
        k.ledge("steel", p, h - 3, h + 2, 0.7)
        k.cap("roof", p, h + 1)
        k.prism("steel_dark", ngon(x, y, w * 0.55, 8), h + 1, h + 8, cap="roof")
    if light:
        crown_line(k, light, p, h + (1.6 if kind != "gable" else -h * 0.14 + 1.4), 1.3, 0.75)
    if h > 150:
        k.beacon(x - w * 0.3, y, h * 1.12 if kind == "step" else h + (8 if kind != "gable" else 0), 2.0, 4)


def skyline(k):
    """Downtown seen from the northwest corridor: 1.6 km of layered towers facing -Y."""
    braced(k, -610, 250)
    four_lanterns(k, -505, 330)
    corncob(k, -232, 60)
    corncob(k, -184, 78)
    glass_spire(k, -85, 150)
    waves(k, 40, 420)
    white_slab(k, 118, 330)
    chevron_tower(k, 205, 250)
    diamond(k, -20, 330)
    bundled(k, 395, 230)
    lantern_tower(k, 505, 330)
    pyramid_tower(k, 610, 210)
    w, c, m = "accent_warm", "accent_cyan", "accent_magenta"
    for t in (
        ("slab", -772, 190, 17, 12, 92, None), ("step", -722, 300, 20, 16, 150, w), ("ribbed", -700, 90, 15, 13, 78, None),
        ("oct", -548, 130, 15, 15, 128, None), ("slab", -668, 390, 16, 14, 176, None), ("round", -452, 200, 15, 15, 164, c),
        ("wedge", -412, 330, 18, 15, 206, w), ("ribbed", -398, 110, 19, 14, 118, None), ("step", -345, 240, 19, 17, 188, w),
        ("slab", -330, 420, 22, 13, 232, None), ("gable", -300, 120, 16, 14, 132, w), ("oct", -268, 330, 17, 17, 246, None),
        ("ribbed", -205, 250, 21, 15, 196, w), ("slab", -150, 420, 15, 15, 258, None), ("gable", -130, 40, 15, 12, 96, None),
        ("ribbed", 0, 60, 22, 14, 138, None), ("round", 42, 200, 16, 16, 178, None), ("step", 92, 90, 18, 16, 152, w),
        ("slab", 160, 130, 19, 13, 168, c), ("wedge", 262, 120, 17, 16, 186, m), ("ribbed", 285, 360, 20, 16, 262, None),
        ("oct", 330, 90, 14, 14, 142, None), ("slab", 322, 210, 14, 18, 214, None), ("step", 452, 90, 17, 15, 134, None),
        ("ribbed", 470, 210, 18, 15, 208, None), ("wedge", 556, 100, 19, 15, 158, c), ("slab", 575, 420, 17, 14, 236, w),
        ("gable", 668, 330, 18, 15, 192, w), ("round", 690, 110, 14, 14, 112, None), ("slab", 722, 230, 16, 13, 148, None),
        ("ribbed", 772, 330, 18, 14, 124, None),
    ):
        backdrop(k, *t)
    # near-west low-rise in two broken rows closes the feet of the towers
    rng = random.Random(90)
    for y0, gap, hs in ((0, 16, (13, 17, 17, 21, 25, 32)), (44, 7, (28, 36, 46, 52, 64, 40))):
        x = -800 + y0 * 0.2
        while x < 770:
            bw, h, y = rng.uniform(22, 48), rng.choice(hs) + rng.uniform(0, 4), y0 + rng.uniform(0, 14)
            p = rect(x, min(x + bw, 800), y, y + rng.uniform(14, 22))
            k.skin("facade_loft" if rng.random() < 0.45 else "facade_tower", p, 0, h, u0=x + 900)
            k.cap("roof", p, h + 1.2)
            k.ledge("concrete", p, h - 1, h + 1.2, 0.5, under=False)
            if rng.random() < 0.5:
                bx = x + bw * rng.uniform(0.15, 0.5)
                k.box("steel_dark", bx, bx + bw * 0.25, y + 4, y + 11, h, h + rng.uniform(3, 6), "b")
            x += bw + (rng.uniform(1, gap) if rng.random() < 0.7 else gap * 1.6)


BUILDERS = {
    "campus_slab": campus_slab, "campus_twin": campus_twin, "campus_curve": campus_curve, "campus_atrium": campus_atrium,
    "parking_deck": parking_deck, "logistics_dock": logistics_dock, "logistics_tanks": logistics_tanks, "water_tower": water_tower,
    "oasis": oasis, "ohare_tower": ohare_tower, "terminal_hall": terminal_hall, "hangar": hangar,
    "jetliner": jetliner, "approach_lights": approach_lights,
    "loft_block": loft_block, "loft_corner": loft_corner, "midrise_deco": midrise_deco, "church": church, "skyline": skyline,
}

if __name__ == "__main__":
    nl.build("architecture.glb", {n: (lambda n=n, f=f: finish(n, f, n not in ("jetliner", "skyline"))) for n, f in BUILDERS.items()})
