"""Coachbuilding tools: smooth body sheets, trim lines cut into them, and turned or swept parts.

A body is one B-spline sheet per half, skinned over sections. Every trim line (glass, shut lines, lamps,
intakes, arches) is projected onto that sheet and triangulated into it, so edges stay crisp while shading
normals still come from the smooth sheet.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

import nl

HUB_Z = 0.352
ARCH_R = 0.388
# Stills need no baked shading.
QUICK = nl.args()[1] is not None
# Materials the engine draws from their UVs.
MAPPED = {"glass", "mirror", "plate", "plate_own", "ambient_strip", "screen_cluster", "screen_center", "lamp_shift"}


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def spline(pts, step=.02):
    """Catmull-Rom through points of any dimension, sampled roughly every `step`."""
    p = np.asarray(pts, float)
    p = np.concatenate([2 * p[:1] - p[1:2], p, 2 * p[-1:] - p[-2:-1]])
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for t in np.arange(0, 1, 1 / max(1, math.ceil(np.linalg.norm(c - b) / step))):
            out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return np.array(out + [p[-2]])


class Plan:
    """Bumper outline seen from above, addressed by arc length from the centreline."""

    def __init__(self, pts):
        self.p = spline(pts, .01)
        self.s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(self.p, axis=0), axis=1))])

    def at(self, s, inset=0.0):
        s = np.asarray(s, float)
        q = lambda v: np.stack([np.interp(v, self.s, self.p[:, 0]), np.interp(v, self.s, self.p[:, 1])], -1)
        d = q(s + .01) - q(np.maximum(s - .01, 0))
        d /= np.linalg.norm(d, axis=-1, keepdims=True)
        n = np.stack([np.abs(d[..., 1]), np.abs(d[..., 0]) * np.sign(self.p[0, 1])], -1)
        return q(s) - n * np.asarray(inset)[..., None]

    def run(self, y):
        """Arc length at which the outline has come back to `y`."""
        k = np.sign(self.p[0, 1])
        return float(np.interp(-k * y, -k * self.p[:, 1], self.s))

    def back(self, x):
        """How far behind the tip the outline is at half-width `x`."""
        i = np.argmax(self.p[:, 0])
        return np.abs(self.p[0, 1] - np.interp(x, self.p[:i + 1, 0], self.p[:i + 1, 1]))


SIDE_T = [0, .07, .22, .48, .74, .93, 1]


def corner(plan, s8, s14, z8, z14, inset):
    """Rows 8-14 of a section, running down the bumper corner."""
    t = np.array(SIDE_T)
    xy = plan.at(s8 + (s14 - s8) * t, np.array(inset))
    return [(x, y, z) for (x, y), z in zip(xy, z8 + (z14 - z8) * t)]


def bumper(plan, face, crown, s8, s14, z0, z8, z14):
    """Section across a bumper face (rows 0-8) and down its corner (rows 8-14).

    `face` lists (z, inset) down the middle of the bumper and `crown` lists (s, z) of the fender top. The
    inset fades from the face profile to the door-side profile around the corner.
    """
    u, v = np.arange(8) / 8, np.array(SIDE_T)
    s = np.concatenate([s8 * u, s8 + (s14 - s8) * v])
    z = np.concatenate([z0 + (z8 - z0) * u ** 2, z8 + (z14 - z8) * v])
    top = np.interp(s, *zip(*crown))
    front = np.interp(z, *zip(*sorted(face)))
    side = np.interp(top - z, [0, .035, .10], [.045, .016, 0]) + np.interp(z, [.15, .19, .31, .48, .60], [.047, .008, .002, .009, 0])
    w = smooth(.72, 1.12, s)
    xy = plan.at(s, front + (side - front) * w)
    return [(x, y, h) for (x, y), h in zip(xy, z)]


def section(ys, pts, side=None):
    """Section through the cabin; `side` replaces rows 8-14 with corner() arguments."""
    ys = [ys] * len(pts) if isinstance(ys, (int, float)) else ys
    return [(x, y, z) for y, (x, z) in zip(ys, pts)] + (corner(*side) if side else [])


class Sheet:
    """Uniform cubic B-spline over a control net, mirror-continuous across x = 0."""

    def __init__(self, net, flare=None):
        self.m, self.n = net.shape[0] - 1, net.shape[1] - 1
        first, last = 2 * net[:1] - net[1:2], 2 * net[-1:] - net[-2:-1]
        net = np.concatenate([first, net, last], 0)
        left = net[:, 1:2] * np.array([-1, 1, 1])
        right = 2 * net[:, -1:] - net[:, -2:-1]
        self.net = np.concatenate([left, net, right], 1)
        self.flare = flare
        self._skin(10)

    def _skin(self, k):
        """Fine triangles for casting rays at."""
        us, vs = np.linspace(0, self.m, self.m * k + 1), np.linspace(0, self.n, self.n * k + 1)
        self.grid = np.stack(np.meshgrid(us, vs, indexing="ij"), -1).reshape(-1, 2)
        nv = len(vs)
        i, j = np.meshgrid(np.arange(len(us) - 1), np.arange(nv - 1), indexing="ij")
        a = (i * nv + j).ravel()
        self.tris = np.concatenate([np.stack([a, a + 1, a + nv + 1], 1), np.stack([a, a + nv + 1, a + nv], 1)])
        self.pts = self.at(self.grid)
        self.bvh = BVHTree.FromPolygons(self.pts.tolist(), self.tris.tolist(), all_triangles=True)

    def at(self, uv):
        uv = np.asarray(uv, float).reshape(-1, 2)
        iu = np.clip(np.floor(uv[:, 0]).astype(int), 0, self.m - 1)
        iv = np.clip(np.floor(uv[:, 1]).astype(int), 0, self.n - 1)
        basis = lambda t: np.stack([(1 - t) ** 3, 3 * t ** 3 - 6 * t ** 2 + 4, -3 * t ** 3 + 3 * t ** 2 + 3 * t + 1, t ** 3], 1) / 6
        bu, bv = basis(uv[:, 0] - iu), basis(uv[:, 1] - iv)
        out = np.zeros((len(uv), 3))
        for a in range(4):
            for b in range(4):
                out += (bu[:, a] * bv[:, b])[:, None] * self.net[iu + a, iv + b]
        return self.flare(out) if self.flare else out

    def normal(self, uv):
        uv = np.asarray(uv, float).reshape(-1, 2)
        e = 0.02
        lo_u, hi_u = np.clip(uv[:, 0] - e, 0, self.m), np.clip(uv[:, 0] + e, 0, self.m)
        lo_v, hi_v = np.clip(uv[:, 1] - e, 0, self.n), np.clip(uv[:, 1] + e, 0, self.n)
        du = self.at(np.stack([hi_u, uv[:, 1]], 1)) - self.at(np.stack([lo_u, uv[:, 1]], 1))
        dv = self.at(np.stack([uv[:, 0], hi_v], 1)) - self.at(np.stack([uv[:, 0], lo_v], 1))
        n = np.cross(du, dv)
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
        n[uv[:, 1] < 1e-6, 0] = 0
        return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)

    def shading(self, uv, tris):
        """Normals at the corners of each triangle."""
        return self.normal(uv)[tris]

    def cast(self, origin, direction):
        """(u, v) where a ray meets the sheet, or None."""
        hit, _, idx, _ = self.bvh.ray_cast(Vector(origin), Vector(direction).normalized())
        if idx is None:
            return None
        ids = self.tris[idx]
        a, b, c = self.pts[ids]
        t = np.linalg.lstsq(np.stack([b - a, c - a], 1), np.array(hit) - a, rcond=None)[0]
        ga, gb, gc = self.grid[ids]
        return ga + (gb - ga) * t[0] + (gc - ga) * t[1]


class Facets(Sheet):
    """Flat panels folded along straight lines. Trims like a Sheet, but passes through its net and stays sharp along it."""

    def __init__(self, net):
        self.net = np.asarray(net, float)
        self.m, self.n, self.flare = self.net.shape[0] - 1, self.net.shape[1] - 1, None
        self._skin(6)

    def _cell(self, uv, within=None):
        """Panel each point is on, how far across it the point is, and the panel's four corners."""
        c = np.clip(np.floor(uv if within is None else within).astype(int), 0, (self.m - 1, self.n - 1))
        i, j = c.T
        return uv - c, self.net[i, j], self.net[i + 1, j], self.net[i, j + 1], self.net[i + 1, j + 1]

    def at(self, uv):
        uv = np.asarray(uv, float).reshape(-1, 2)
        t, a, b, c, d = self._cell(uv)
        s, t = t[:, :1], t[:, 1:]
        return (a * (1 - s) + b * s) * (1 - t) + (c * (1 - s) + d * s) * t

    def normal(self, uv, within=None):
        uv = np.asarray(uv, float).reshape(-1, 2)
        t, a, b, c, d = self._cell(uv, within)
        s, t = t[:, :1], t[:, 1:]
        n = np.cross((b - a) * (1 - t) + (d - c) * t, (c - a) * (1 - s) + (d - b) * s)
        return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)

    def shading(self, uv, tris):
        n = np.stack([self.normal(uv[tris[:, k]], uv[tris].mean(1)) for k in range(3)], 1)
        # The two halves are one plate, so nothing folds along the centreline.
        n[uv[tris][:, :, 1] < 1e-6, 0] = 0
        return n / np.linalg.norm(n, axis=2, keepdims=True)

    def folds(self):
        """Corners of the net and the straight lines between them."""
        m, n = self.m + 1, self.n + 1
        at = [(i, j) for i in range(m) for j in range(n)]
        return at, [(i * n + j, i * n + j + 1) for i in range(m) for j in range(n - 1)] + [(i * n + j, i * n + n + j) for i in range(m - 1) for j in range(n)]


# ---------------------------------------------------------------- trimming the sheet

class Trim:
    """Regions cut into a sheet. Later regions win; each may be sunk (or raised) and carry its own material."""

    def __init__(self, sheet, front, rear, hub=HUB_Z):
        self.sheet, self.front, self.rear, self.hub, self.regions, self.guides = sheet, front, rear, hub, [], []

    def side(self, pts):
        """(y, z) seen from the right."""
        return self._project(pts, lambda y, z: ((3, y, z), (-1, 0, 0)))

    def top(self, pts):
        """(x, y) seen from above."""
        return self._level(pts, self._project(pts, lambda x, y: ((max(x, 0), y, 3), (0, 0, -1))))

    def behind(self, pts):
        """(x, z) seen from straight behind."""
        return self._level(pts, self._project(pts, lambda x, z: ((max(x, 0), -5, z), (0, 1, 0))))

    def nose(self, pts):
        """(distance round the bumper, z)."""
        return self._bumper(pts, self.front, 1.0)

    def tail(self, pts):
        return self._bumper(pts, self.rear, -1.0)

    @staticmethod
    def _level(pts, uv):
        """Points given on the centreline stay on it."""
        if len(uv) == len(pts):
            uv[np.asarray(pts, float)[:, 0] < 1e-6, 1] = 0
        return uv

    @staticmethod
    def _radial(plan, s, z, y0):
        x, y = plan.at(max(s, 0))
        d = Vector((x, y - y0, 0)).normalized()
        return (Vector((x, y, z)) + d * .5, -d)

    def _bumper(self, pts, plan, y0):
        return self._level(pts, self._project(pts, lambda s, z: self._radial(plan, s, z, y0)))

    def _project(self, pts, ray):
        hits = [self.sheet.cast(*ray(*p)) for p in pts]
        out = np.array([h for h in hits if h is not None])
        assert len(out) > .5 * len(pts), "curve misses the body"
        return out

    @staticmethod
    def uv(corners, radius=.12):
        """Rounded polygon given directly in (u, v)."""
        return dense(rounded(corners, radius, 3), .15, True)

    def area(self, uv, material, depth=0.0, wall=None, drop=False, push=None):
        """Fill a closed loop. `push` moves the floor along a fixed vector instead of the normal."""
        self.regions.append(([np.asarray(uv, float)], material, depth, wall or material, drop, push))

    def line(self, uv, width, material="trim", depth=.007, closed=False):
        """Cut a groove of constant width along a (u, v) polyline."""
        uv = np.asarray(uv, float)
        keep = [0]
        p = self.sheet.at(uv)
        for i in range(1, len(uv)):
            if np.linalg.norm(p[i] - p[keep[-1]]) > .004:
                keep.append(i)
        uv = uv[keep]
        n = len(uv)
        e = 1e-3
        p = self.sheet.at(uv)
        du = (self.sheet.at(uv + [e, 0]) - self.sheet.at(uv - [e, 0])) / (2 * e)
        dv = (self.sheet.at(uv + [0, e]) - self.sheet.at(uv - [0, e])) / (2 * e)
        nor = self.sheet.normal(uv)
        a, b = [], []
        for i in range(n):
            prv, nxt = (p[i - 1], p[(i + 1) % n]) if closed else (p[max(i - 1, 0)], p[min(i + 1, n - 1)])
            t = (nxt - prv) / np.linalg.norm(nxt - prv)
            side = np.cross(nor[i], t)
            step = np.linalg.lstsq(np.stack([du[i], dv[i]], 1), side * width / 2, rcond=None)[0]
            a.append(uv[i] + step)
            b.append(uv[i] - step)
        quads = [[a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]] for i in range(n if closed else n - 1)]
        self.regions.append((quads, material, depth, material, False, None))

    def opening(self, y, radius=ARCH_R):
        """Cut one wheel arch, with rows of points round it so the flare stays smooth."""
        ring = self.side(arc(y, radius, -32, 212, 60, self.hub))
        n = self.sheet.n
        self.area([(ring[0][0], n), *ring, (ring[-1][0], n)], "trim", drop=True)
        if isinstance(self.sheet, Facets):
            return
        for k, dr in enumerate((.010, .022, .040, .068, .105, .150, .200)):
            a = 1.6 * (k % 2)
            self.guides.append(self.side([q for q in arc(y, radius + dr, -24 + a, 204 + a, 56 - 4 * k) if q[1] < .74]))

    def divisions(self, step):
        """Grid divisions per span that keep cells near `step` metres."""
        sh, m, n = self.sheet, self.sheet.m, self.sheet.n
        us, vs = np.arange(m + 1), np.arange(n + 1)
        g = sh.at(np.stack(np.meshgrid(us, vs, indexing="ij"), -1).reshape(-1, 2)).reshape(m + 1, n + 1, 3)
        du = np.linalg.norm(np.diff(g, axis=0), axis=2).max(1)
        dv = np.linalg.norm(np.diff(g, axis=1), axis=2).max(0)
        return [int(np.clip(round(d / step), 1, 7)) for d in du], [int(np.clip(round(d / step), 1, 5)) for d in dv]

    def build(self, base, nu, nv):
        """Triangulate the sheet with every region cut in. `nu`/`nv` give grid divisions per span."""
        sh = self.sheet
        lines = lambda divs: np.concatenate([[i + k / d for k in range(d)] for i, d in enumerate(divs)] + [[len(divs)]])
        verts, edges, loops = [], [], []
        for r, (polys, *_rest) in enumerate(self.regions):
            for poly in polys:
                poly = np.array(poly)
                poly[:, 0] = np.clip(poly[:, 0], 0, sh.m)
                poly[:, 1] = np.where(poly[:, 1] < 2e-3, 0, np.minimum(poly[:, 1], sh.n))
                x, y = poly[:, 0], poly[:, 1]
                if np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)) < 0:
                    poly = poly[::-1]
                a, n = len(verts), len(poly)
                edges += [(a + i, a + (i + 1) % n) for i in range(n)]
                loops.append((r, poly))
                verts += poly.tolist()
        cut = np.array(verts)
        cutp = sh.at(cut)
        g = np.stack(np.meshgrid(lines(nu), lines(nv), indexing="ij"), -1).reshape(-1, 2)
        gp = sh.at(g)
        near = np.array([np.min(np.sum((cutp - q) ** 2, 1)) for q in gp]) < .007 ** 2
        rim = ((g[:, 0] == 0) | (g[:, 0] == sh.m)) & ((g[:, 1] == 0) | (g[:, 1] == sh.n))
        g = g[~near | rim]
        links = []
        if self.guides:
            # Denser rows that follow a feature replace the plain grid around them.
            extra, first = np.concatenate(self.guides), np.cumsum([0] + [len(q) for q in self.guides])
            ep = sh.at(extra)
            clear = lambda q, r, pts: np.min(np.sum((pts - q) ** 2, 1)) > r * r
            keep = np.array([clear(q, .022, ep) for q in sh.at(g)]) | (g[:, 1] < 1e-6) | (g[:, 1] > sh.n - 1e-6)
            free = np.array([clear(q, .006, cutp) for q in ep])
            slot = np.cumsum(free) - 1 + len(verts) + keep.sum()
            links = [(int(slot[i]), int(slot[i + 1])) for i in range(len(extra) - 1) if free[i] and free[i + 1] and i + 1 not in first]
            g = np.concatenate([g[keep], extra[free]])
        if isinstance(sh, Facets):
            corners, folds = sh.folds()
            links += [(len(verts) + len(g) + a, len(verts) + len(g) + b) for a, b in folds]
            g = np.concatenate([g, corners])
        pts, _, tris, *_ = delaunay_2d_cdt([Vector(v) for v in verts + g.tolist()], edges + links, [], 0, 1e-6, True)
        uv = np.array([tuple(q) for q in pts])
        tris = np.array(tris)
        a, b = uv[tris[:, 1]] - uv[tris[:, 0]], uv[tris[:, 2]] - uv[tris[:, 0]]
        tris = tris[np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) > 1e-9]
        # Each triangle belongs to the last region its centre falls in.
        mid, tag = uv[tris].mean(1), np.full(len(tris), -1)
        for r, poly in loops:
            lo, hi = poly.min(0), poly.max(0)
            near = np.nonzero(((mid >= lo) & (mid <= hi)).all(1))[0]
            if not len(near):
                continue
            q, p0, p1 = mid[near][:, None], poly[None], np.roll(poly, -1, 0)[None]
            across = (p0[..., 1] > q[..., 1]) != (p1[..., 1] > q[..., 1])
            rise = np.where(across, p1[..., 1] - p0[..., 1], 1)
            hit = across & (q[..., 0] < p0[..., 0] + (q[..., 1] - p0[..., 1]) * (p1[..., 0] - p0[..., 0]) / rise)
            tag[near[hit.sum(1) % 2 == 1]] = r
        P, N, S = sh.at(uv), sh.normal(uv), sh.shading(uv, tris)
        facing = np.einsum("ij,ij->i", np.cross(P[tris[:, 1]] - P[tris[:, 0]], P[tris[:, 2]] - P[tris[:, 0]]), S.sum(1))
        tris[facing < 0], S[facing < 0] = tris[facing < 0][:, ::-1], S[facing < 0][:, ::-1]

        out = Skin()

        def moved(i, r):
            if r < 0:
                return P[i]
            _, _, depth, _, _, push = self.regions[r]
            return P[i] + (np.array(push) if push is not None else -N[i] * depth)

        shared = {}
        for t, r, shade in zip(tris, tag, S):
            if r >= 0 and self.regions[r][4]:
                r = -2
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                shared.setdefault((min(a, b), max(a, b)), []).append((r, a, b))
            if r != -2:
                out.tri([moved(i, r) for i in t], shade, base if r < 0 else self.regions[r][1])
        for sides in shared.values():
            if len(sides) != 2 or sides[0][0] == sides[1][0] or -2 in (sides[0][0], sides[1][0]):
                continue
            (r0, a, b), (r1, _, _) = sides
            q = [moved(a, r0), moved(a, r1), moved(b, r1), moved(b, r0)]
            if max(np.linalg.norm(q[0] - q[1]), np.linalg.norm(q[2] - q[3])) < 1e-5:
                continue
            m = self.regions[max(r0, r1)][3]
            n = np.cross(q[2] - q[0], q[3] - q[1])
            n = n / (np.linalg.norm(n) + 1e-12)
            out.tri([q[0], q[1], q[2]], [n] * 3, m)
            out.tri([q[0], q[2], q[3]], [n] * 3, m)
        return out


class Skin:
    """Triangle soup with explicit normals."""

    def __init__(self):
        self.p, self.n, self.m, self.uv = [], [], [], []

    def tri(self, p, n, m, uv=((0, 0),) * 3):
        self.p.append(p)
        self.n.append(n)
        self.m.append(m)
        self.uv.append(uv)

    def mirrored(self):
        flip = np.array([-1, 1, 1])
        swap = {"lamp_turn_r": "lamp_turn_l"}
        out = Skin()
        for p, n, m, uv in zip(self.p, self.n, self.m, self.uv):
            out.tri([q * flip for q in p][::-1], [q * flip for q in n][::-1], swap.get(m, m), uv[::-1])
        return out

    def add(self, ob, angle=38):
        """Take over an object's triangles with the normals nl.join gives them."""
        ob = nl.join([ob], "part", angle)
        me = ob.data
        names = [m.name for m in me.materials]
        nor = me.corner_normals
        uvs = me.uv_layers[0].data
        for f in me.polygons:
            self.tri([np.array(me.vertices[i].co) for i in f.vertices], [np.array(nor[i].vector) for i in f.loop_indices],
                     names[f.material_index], [tuple(uvs[i].uv) for i in f.loop_indices])
        bpy.data.objects.remove(ob)
        return self

    def shade(self, reach=.30, rays=28, glow=()):
        """How much of the sky each corner loses to parts around it, 0 open to 1 buried, kept in the spare U.

        `glow` lists light strips as (points, brightness). What they throw on each corner goes in the V.
        Faces that already use their UVs (screens, plates, mirrors) keep them.
        """
        if QUICK:
            return self
        solid = [i for i, m in enumerate(self.m) if m != "glass"]
        soup = np.array([self.p[i] for i in solid], float).reshape(-1, 3)
        tree = BVHTree.FromPolygons(soup.tolist(), np.arange(len(soup)).reshape(-1, 3).tolist(), all_triangles=True)
        k = np.arange(rays) + .5
        r, a = np.sqrt(k / rays), k * math.pi * (3 - math.sqrt(5))
        dome = np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - k / rays)], 1)
        seen, lamps = {}, [((a[1:] + a[:-1]) / 2, np.linalg.norm(np.diff(a, axis=0), axis=1) * k / math.pi) for a, k in glow]
        at, run = (np.concatenate([lamp[i] for lamp in lamps]) for i in (0, 1)) if lamps else (None, None)
        for i, m in enumerate(self.m):
            if m in MAPPED:
                continue
            out = []
            for q, n in zip(self.p[i], self.n[i]):
                key = (*np.round(q, 4), *np.round(n, 1))
                if key not in seen:
                    n = np.asarray(n, float)
                    n = n / (np.linalg.norm(n) + 1e-12)
                    side = np.cross(n, (0, 0, 1) if abs(n[2]) < .9 else (1, 0, 0))
                    side /= np.linalg.norm(side)
                    dirs = dome @ np.stack([side, np.cross(n, side), n])
                    start, lost = Vector(np.asarray(q) + n * .0025), 0.0
                    for d in dirs:
                        far = tree.ray_cast(start, Vector(d), reach)[3]
                        if far is not None:
                            lost += 1 - (far / reach) ** 2
                    lit = 0.0
                    if lamps:
                        to = at - q
                        d2 = (to * to).sum(1) + 9e-5
                        lit = float((run / d2 * np.maximum(0, .15 + .85 * (to @ n) / np.sqrt(d2))).sum()) * .012
                    seen[key] = (round(min(1., lost / rays) * 32) / 32, round(min(1., lit) * 64) / 64)
                out.append(seen[key])
            self.uv[i] = tuple(out)
        return self

    def object(self, name, origin=(0, 0, 0)):
        """Weld into one mesh object that keeps the normals."""
        index, verts, faces, slots, uvs, nor = {}, [], [], [], [], []
        mats = list(dict.fromkeys(self.m))
        for p, n, m, uv in zip(self.p, self.n, self.m, self.uv):
            ids = []
            for q, k in zip(p, n):
                key = (*np.round(q, 5), *np.round(k, 2), m)
                if key not in index:
                    index[key] = len(verts)
                    verts.append(np.asarray(q) - origin)
                ids.append(index[key])
            if len(set(ids)) == 3:
                faces.append(ids)
                slots.append(mats.index(m))
                uvs += uv
                nor += [tuple(k) for k in n]
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(v) for v in verts], [], faces)
        layer = me.uv_layers.new(name="UVMap")
        for i, uv in enumerate(uvs):
            layer.data[i].uv = uv
        for m in mats:
            me.materials.append(nl.mat(m))
        me.polygons.foreach_set("material_index", slots)
        me.shade_smooth()
        me.normals_split_custom_set(nor)
        ob = bpy.data.objects.new(name, me)
        ob.location = origin
        bpy.context.scene.collection.objects.link(ob)
        return ob


# ---------------------------------------------------------------- shared part builders

def outward(ob):
    """Make a closed part's faces point outwards."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def lathe(profile, material, segs=64, at=(0, 0, 0), closed=False):
    """Revolve (x, r) points about the X axis."""
    rings = [[(at[0] + x, at[1] + r * math.cos(t), at[2] + r * math.sin(t)) for t in np.arange(segs) * 2 * math.pi / segs]
             for x, r in profile]
    if closed:
        rings.append(rings[0])
    return outward(nl.loft(rings, material, caps=False))


def rounded(points, radius, steps=4):
    """Polygon with rounded corners; `radius` may be a list, one per corner."""
    pts = [np.array(p, float) for p in points]
    rs = radius if isinstance(radius, (list, tuple)) else [radius] * len(pts)
    out = []
    for i, p in enumerate(pts):
        a, b = pts[i - 1] - p, pts[(i + 1) % len(pts)] - p
        r = min(rs[i], .49 * np.linalg.norm(a), .49 * np.linalg.norm(b))
        if r <= 0:
            out.append(p)
            continue
        a, b = p + a / np.linalg.norm(a) * r, p + b / np.linalg.norm(b) * r
        out += [(1 - t) ** 2 * a + 2 * t * (1 - t) * p + t * t * b for t in np.linspace(0, 1, steps + 1)]
    return np.array(out)


def dense(points, step=.03, closed=False):
    """Insert points so no segment is longer than `step`."""
    p = [np.array(q, float) for q in points]
    out = []
    for a, b in zip(p, p[1:] + (p[:1] if closed else [])):
        n = max(1, math.ceil(np.linalg.norm(b - a) / step))
        out += [a + (b - a) * k / n for k in range(n)]
    return np.array(out if closed else out + [p[-1]])


def strip(path, profile, material, up=(0, 0, 1), scale=None):
    """Sweep a closed (side, up) profile along a path, kept upright. `scale` tapers it per point."""
    path = [Vector(p) for p in path]
    rings = []
    for i, p in enumerate(path):
        d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        a = d.cross(Vector(up)).normalized()
        b = a.cross(d)
        k = scale[i] if scale is not None else 1
        rings.append([p + (a * s + b * t) * k for s, t in profile])
    return outward(nl.loft(rings, material))


def arc(y, r, a0, a1, n, hub=HUB_Z):
    return [(y + r * math.cos(t), hub + r * math.sin(t)) for t in np.radians(np.linspace(a0, a1, n))]


def turned(ob, at, axis):
    """Aim a part built along +X at `axis` and move it to `at`."""
    ob.matrix_world = Matrix.Translation(Vector(at)) @ Vector(axis).to_track_quat("X", "Z").to_matrix().to_4x4()
    return nl.apply(ob)


def grid(rows, material, close=False):
    """Skin a grid of points given as rows; facing is fixed by the caller with `face`."""
    return nl.loft([[tuple(p) for p in r] for r in rows], material, closed_ring=close, caps=False)


def face(ob, towards):
    """Flip an open surface so most of it faces a point."""
    s = sum((Vector(towards) - f.center).dot(f.normal) * f.area for f in ob.data.polygons)
    if s < 0:
        ob.data.flip_normals()
    return ob


def curve(*knots):
    """Smooth curve through (at, value) knots that never overshoots them, flat beyond both ends."""
    x, y = np.array(sorted(knots), float).T
    h, d = np.diff(x), np.diff(y) / np.diff(x)
    m = np.zeros(len(x))
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])

    def at(q):
        q = np.clip(np.asarray(q, float), x[0], x[-1])
        i = np.clip(np.searchsorted(x, q, side="right") - 1, 0, len(h) - 1)
        t, u = (q - x[i]) / h[i], 1 - (q - x[i]) / h[i]
        return u * u * (1 + 2 * t) * y[i] + t * t * (3 - 2 * t) * y[i + 1] + h[i] * t * u * (u * m[i] - t * m[i + 1])
    return at


class Form:
    """Shape of a body. A few feature lines run nose to tail, and the sheet's control sections are read off them.

    Rows run from the centreline (0) over the cant rail or hood crease (4), belt (6), fender crest (8) and
    shoulder (9) to the sill (14). `stations` lists (centre y, side y, wrap, centre z, rail x, rail z) from the
    top of the nose to the end of the deck; `wrap` is how far a section follows the bumper round, 0 to 1.
    `nose` and `tail` list (z at the centre, z at the corner) of the sections running across each bumper.
    """
    LEAN = np.array([0, .04, .16, .42, .80, .93, 1, 1, 1, 1, 1, 1, 1, 1, 1])
    DOWN = np.array([.165, .476, .746, .937, 1])

    def __init__(self, plan_f, plan_r, face_f, face_r, crown_f, crown_r, nose, tail, stations, belt_x, belt_z, shoulder_x, shoulder_z,
                 waist, axles, sill=.15, crest=None, crown=.014, glass_bulge=.008, tuck=(-.004, .012, .018, .070), flare=(.026, .022),
                 reach_f=(.60, .88, .90, 1.11), reach_r=(.97, .71, 1.13, .88), crisp=.12, hood=None, arch=ARCH_R, hub=HUB_Z):
        self.__dict__.update({k: v for k, v in locals().items() if k != "self"})
        self.front, self.rear = Plan(plan_f), Plan(plan_r)

    def section(self, y0, y1, wrap, c, xr, zr):
        ys = y0 + (y1 - y0) * self.LEAN
        yb, side = ys[6], ys[9]
        xb, zb, xs, zs = (float(f(v)) for f, v in ((self.belt_x, yb), (self.belt_z, yb), (self.shoulder_x, side), (self.shoulder_z, side)))
        lerp = lambda a, b, t: a + (b - a) * t
        x = [xr * f for f in (0, .26, .535, .79, 1)] + [lerp(xr, xb, .5) + self.glass_bulge, xb]
        z = [c - (c - zr) * f for f in (0, .02, .15, .44, 1)] + [lerp(zr, zb, .5) + self.glass_bulge * .4, zb]
        if self.crest:
            xc, zc = (float(f(side)) for f in self.crest)
            x += [lerp(xb, xc, .5), xc, xs]
            z += [lerp(zb, zc, .72), zc, zs]
        else:
            x += [lerp(xb, xs, .38), lerp(xb, xs, .74), xs]
            z += [lerp(zb, zs, .38) + self.crown, lerp(zb, zs, .74) + self.crown, zs]
        if self.hood:
            z = [h + d for h, d in zip(z, self.hood(y0))] + z[len(self.hood(y0)):]
        w = float(self.waist(side))
        t10, t12, t13, t14 = self.tuck
        x += [xs - t10 - w * .35, xs - w, xs - t12 - w * .45, xs - t13, xs - t14]
        z += [zs + (self.sill - zs) * t for t in self.DOWN]
        if wrap:
            plan = self.front if y0 > 0 else self.rear
            way = np.sign(y0)
            limit = plan.at(plan.run(side))[0]
            for i in range(9):
                x[i] = min(x[i], limit * [0, .16, .32, .48, .64, .77, .88, .95, .985][i]) if wrap > .5 else x[i]
                ys[i] = ys[i] - way * wrap * plan.back(x[i])
            s = plan.run(side)
            inset = xs - np.array(x[9:])
            xy = plan.at(s + .12 * np.linspace(0, 1, 6), inset * wrap + (1 - wrap) * inset)
            for i, (px, py) in enumerate(xy):
                x[9 + i] = lerp(xs - inset[i], px, wrap)
                ys[9 + i] = lerp(ys[9 + i], py, wrap)
            x[8], ys[8] = lerp(x[8], (x[7] + x[9]) / 2, wrap), lerp(ys[8], (ys[7] + ys[9]) / 2, wrap)
        return list(zip(x, ys, z))

    def net(self):
        S = []
        ramp = lambda r, n: zip(np.linspace(r[0], r[1], n), np.linspace(r[2], r[3], n)) if n > 1 else [(r[0], r[2])]
        for (z0, z8), (s8, s14) in zip(self.nose, ramp(self.reach_f, len(self.nose))):
            S.append(bumper(self.front, self.face_f, self.crown_f, s8, s14, z0, z8, self.sill))
        S += [self.section(*st) for st in self.stations]
        for (z0, z8), (s8, s14) in zip(self.tail, ramp(self.reach_r, len(self.tail))):
            S.append(bumper(self.rear, self.face_r, self.crown_r, s8, s14, z0, z8, self.sill))
        S = np.array(S, float)
        # Two extra rows hug the shoulder to hold a crease along the cabin, relaxing towards both bumpers.
        a0, b0 = len(self.nose), len(S) - len(self.tail)
        k = np.interp(np.arange(len(S)), [0, a0 - 1, a0 + 2, b0 - 2, b0 + 1, len(S)], [.4, .4, self.crisp, self.crisp, .4, .5])[:, None]
        a, b, c = S[:, 8], S[:, 9], S[:, 10]
        return np.concatenate([S[:, :9], (b + (a - b) * k)[:, None], b[:, None], (b + (c - b) * k * .7)[:, None], S[:, 10:]], 1)

    def swell(self, p):
        """Swell the fenders around both wheels and roll the arch lips outwards."""
        p = p.copy()
        side = smooth(.60, .84, p[:, 0])
        for y, amount in zip(self.axles, self.flare):
            d = np.hypot(p[:, 1] - y, p[:, 2] - self.hub)
            p[:, 0] += side * (amount * (1 - smooth(self.arch - .02, self.arch + .24, d)) + .010 * (1 - smooth(self.arch, self.arch + .035, d)))
        return p

    def sheet(self):
        return Sheet(self.net(), self.swell)

