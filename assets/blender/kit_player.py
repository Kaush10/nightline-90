"""Player car: `gt90` exterior and `cockpit` interior.

The body is one B-spline sheet per half, skinned over hand-placed sections. Every trim line (glass, shut
lines, lamps, intakes, arches) is projected onto that sheet and triangulated into it, so edges stay crisp
while shading normals still come from the smooth sheet.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl  # noqa: E402

AXLE_F, AXLE_R, HUB_Z = 1.46, -1.32, 0.352
ARCH_R = 0.388


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- body sheet
# Rows run from the centreline (0) over the cant rail (4), belt (6), shoulder crease (8, 9) to the sill (14).
# Columns run from the front lip, up the nose, over the car and down the tail.

PLAN_F = [(0, 2.36), (.30, 2.343), (.55, 2.275), (.72, 2.165), (.835, 2.02), (.900, 1.86), (.935, 1.68), (.947, 1.46), (.947, 1.2)]
PLAN_R = [(0, -2.36), (.30, -2.350), (.56, -2.303), (.74, -2.21), (.850, -2.06), (.908, -1.89), (.942, -1.70), (.955, -1.48), (.955, -1.2)]
SIDE_T = [0, .07, .22, .48, .74, .93, 1]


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


FRONT, REAR = Plan(PLAN_F), Plan(PLAN_R)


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


def body_net():
    S = []
    face = [(.150, .050), (.185, .010), (.310, .003), (.440, .000), (.540, .018), (.602, .056), (.640, .075)]
    f = lambda *a: S.append(bumper(FRONT, face, [(.60, .640), (.88, .648), (1.05, .690), (1.24, .755)], *a))
    f(.60, .90, .150, .150, .150)
    f(.62, .93, .185, .185, .150)
    f(.66, .97, .310, .315, .150)
    f(.72, 1.01, .440, .450, .150)
    f(.79, 1.06, .540, .560, .150)
    f(.88, 1.11, .602, .635, .150)
    crown = [.040, .016, .000, .010, .003, .008, .047]
    S.append(section([2.16, 2.155, 2.14, 2.115, 2.08, 2.04, 1.995, 1.95],
                     [(0, .657), (.12, .657), (.24, .658), (.36, .662), (.48, .669), (.59, .679), (.69, .691), (.770, .699)],
                     (FRONT, 1.05, 1.18, .690, .150, crown)))
    S.append(section([1.84, 1.84, 1.835, 1.83, 1.82, 1.80, 1.78, 1.76],
                     [(0, .731), (.13, .731), (.27, .729), (.40, .720), (.52, .724), (.63, .743), (.73, .762), (.815, .768)],
                     (FRONT, 1.24, 1.26, .754, .150, crown)))
    S.append(section(1.46,
                     [(0, .785), (.13, .784), (.27, .780), (.40, .767), (.52, .770), (.63, .793), (.73, .812), (.820, .812),
                      (.895, .790), (.930, .757), (.950, .660), (.940, .48), (.944, .31), (.94, .19), (.90, .150)]))
    S.append(section([1.18] * 9 + [1.16] * 6,
                     [(0, .821), (.13, .820), (.27, .816), (.40, .803), (.52, .805), (.64, .822), (.74, .831), (.825, .824),
                      (.898, .796), (.934, .760), (.946, .665), (.922, .48), (.935, .31), (.935, .19), (.88, .150)]))
    S.append(section([1.06, 1.055, 1.03, .985, .92, .88, .86, .86] + [.88] * 7,
                     [(0, .836), (.14, .835), (.28, .833), (.42, .832), (.55, .836), (.66, .840), (.75, .839), (.83, .827),
                      (.900, .799), (.938, .763), (.930, .665), (.905, .48), (.926, .31), (.932, .19), (.87, .150)]))
    S.append(section([1.00, .99, .955, .89, .78, .72, .68, .67] + [.66] * 7,
                     [(0, .855), (.15, .855), (.31, .854), (.46, .854), (.605, .856), (.70, .851), (.775, .843), (.84, .829),
                      (.902, .801), (.942, .765), (.925, .665), (.895, .48), (.920, .31), (.930, .19), (.87, .150)]))
    S.append(section([.58, .57, .53, .45, .36, .34, .33, .33] + [.33] * 7,
                     [(0, 1.050), (.15, 1.048), (.31, 1.041), (.455, 1.022), (.575, .988), (.69, .915), (.785, .846), (.843, .830),
                      (.903, .803), (.944, .768), (.922, .665), (.889, .48), (.916, .31), (.928, .19), (.87, .150)]))
    S.append(section([.16, .15, .12, .06, 0, 0, 0, 0] + [0] * 7,
                     [(0, 1.206), (.15, 1.204), (.30, 1.192), (.435, 1.166), (.545, 1.118), (.678, .988), (.788, .850), (.843, .832),
                      (.903, .806), (.945, .772), (.921, .668), (.887, .48), (.916, .31), (.928, .19), (.87, .150)]))
    S.append(section(-.32,
                     [(0, 1.250), (.15, 1.248), (.30, 1.237), (.435, 1.212), (.545, 1.163), (.682, 1.01), (.790, .856), (.845, .838),
                      (.905, .813), (.948, .780), (.925, .676), (.891, .48), (.918, .31), (.930, .19), (.87, .150)]))
    S.append(section(-.74,
                     [(0, 1.230), (.15, 1.228), (.30, 1.217), (.430, 1.192), (.540, 1.143), (.678, 1.00), (.792, .868), (.850, .852),
                      (.912, .828), (.954, .795), (.936, .690), (.906, .48), (.926, .31), (.932, .19), (.87, .150)]))
    S.append(section(-1.12,
                     [(0, 1.162), (.15, 1.160), (.29, 1.150), (.415, 1.127), (.525, 1.082), (.665, .972), (.792, .886), (.862, .872),
                      (.926, .846), (.966, .810), (.956, .705), (.932, .49), (.942, .31), (.936, .19), (.88, .150)]))
    S.append(section(-1.50,
                     [(0, 1.068), (.15, 1.066), (.285, 1.057), (.410, 1.036), (.520, 1.002), (.655, .944), (.780, .902), (.862, .882),
                      (.928, .852), (.966, .814), (.958, .710), (.948, .50), (.945, .31), (.936, .19), (.90, .150)]))
    haunch = [.030, .010, .000, .008, .004, .010, .050]
    S.append(section([-1.86, -1.86, -1.855, -1.85, -1.84, -1.825, -1.81, -1.79],
                     [(0, .976), (.15, .975), (.29, .970), (.42, .960), (.54, .944), (.66, .922), (.765, .900), (.840, .878)],
                     (REAR, 1.25, 1.27, .850, .155, haunch)))
    S.append(section([-2.15, -2.148, -2.14, -2.12, -2.09, -2.05, -2.00, -1.96],
                     [(0, .930), (.15, .930), (.30, .928), (.44, .924), (.57, .917), (.68, .904), (.765, .886), (.822, .866)],
                     (REAR, 1.10, 1.19, .842, .160, haunch)))
    face = [(.230, .070), (.250, .060), (.380, .015), (.520, .000), (.640, .003), (.705, .012), (.728, .046), (.790, .056), (.856, .046),
            (.885, .038), (.925, .006), (.940, .010)]
    r = lambda *a: S.append(bumper(REAR, face, [(.80, .90), (.97, .880), (1.10, .845), (1.25, .850)], *a))
    r(.97, 1.13, .940, .872, .165)
    r(.965, 1.11, .925, .856, .165)
    r(.95, 1.08, .880, .815, .165)
    r(.92, 1.05, .790, .760, .165)
    r(.90, 1.03, .735, .722, .165)
    r(.88, 1.01, .705, .695, .165)
    r(.86, .99, .620, .610, .165)
    r(.81, .96, .520, .510, .165)
    r(.76, .92, .380, .360, .170)
    r(.71, .88, .250, .240, .175)
    S = np.array(S, float)
    # Two extra rows hug row 9 to hold a crisp shoulder crease along the cabin, relaxing towards both bumpers.
    k = np.interp(np.arange(len(S)), [0, 5, 8, 11, 17, 19, 20, len(S)], [.4, .4, .25, .10, .10, .14, .4, .5])[:, None]
    a, b, c = S[:, 8], S[:, 9], S[:, 10]
    return np.concatenate([S[:, :9], (b + (a - b) * k)[:, None], b[:, None], (b + (c - b) * k * .7)[:, None], S[:, 10:]], 1)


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
        k = 10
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


def flare(p):
    """Swell the fenders around both wheels and roll the arch lips outwards."""
    p = p.copy()
    side = smooth(.62, .88, p[:, 0])
    for y, amount in ((AXLE_F, .026), (AXLE_R, .018)):
        d = np.hypot(p[:, 1] - y, p[:, 2] - HUB_Z)
        p[:, 0] += side * (amount * (1 - smooth(ARCH_R - .02, ARCH_R + .24, d)) + .010 * (1 - smooth(ARCH_R, ARCH_R + .035, d)))
    return p


# ---------------------------------------------------------------- trimming the sheet

class Trim:
    """Regions cut into a sheet. Later regions win; each may be sunk (or raised) and carry its own material."""

    def __init__(self, sheet):
        self.sheet, self.regions, self.guides = sheet, [], []

    def side(self, pts):
        return self._project(pts, lambda y, z: ((3, y, z), (-1, 0, 0)))

    def nose(self, pts):
        return self._bumper(pts, FRONT, 1.0)

    def tail(self, pts):
        return self._bumper(pts, REAR, -1.0)

    @staticmethod
    def _radial(plan, s, z, y0):
        x, y = plan.at(max(s, 0))
        d = Vector((x, y - y0, 0)).normalized()
        return (Vector((x, y, z)) + d * .5, -d)

    def _bumper(self, pts, plan, y0):
        out = self._project(pts, lambda s, z: self._radial(plan, s, z, y0))
        out[np.asarray(pts, float)[:, 0] < 1e-6, 1] = 0
        return out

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

    def build(self, base, nu, nv):
        """Triangulate the sheet with every region cut in. `nu`/`nv` give grid divisions per span."""
        sh = self.sheet
        lines = lambda divs: np.concatenate([[i + k / d for k in range(d)] for i, d in enumerate(divs)] + [[len(divs)]])
        verts, faces, owner = [], [], []
        for r, (polys, *_rest) in enumerate(self.regions):
            for poly in polys:
                poly = np.array(poly)
                poly[:, 0] = np.clip(poly[:, 0], 0, sh.m)
                poly[:, 1] = np.where(poly[:, 1] < 2e-3, 0, np.minimum(poly[:, 1], sh.n))
                x, y = poly[:, 0], poly[:, 1]
                if np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)) < 0:
                    poly = poly[::-1]
                faces.append(list(range(len(verts), len(verts) + len(poly))))
                owner.append(r)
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
        pts, _, tris, _, _, origin = delaunay_2d_cdt([Vector(v) for v in verts + g.tolist()], links, faces, 0, 1e-6, True)
        uv = np.array([tuple(q) for q in pts])
        tris = np.array(tris)
        area = np.cross(uv[tris[:, 1]] - uv[tris[:, 0]], uv[tris[:, 2]] - uv[tris[:, 0]])
        tag = np.array([max((owner[f] for f in o), default=-1) for o in origin])
        ok = np.abs(area) > 1e-9
        tris, tag = tris[ok], tag[ok]
        P, N = sh.at(uv), sh.normal(uv)
        facing = np.einsum("ij,ij->i", np.cross(P[tris[:, 1]] - P[tris[:, 0]], P[tris[:, 2]] - P[tris[:, 0]]), N[tris].sum(1))
        tris[facing < 0] = tris[facing < 0][:, ::-1]

        out = Skin()

        def moved(i, r):
            if r < 0:
                return P[i]
            _, _, depth, _, _, push = self.regions[r]
            return P[i] + (np.array(push) if push is not None else -N[i] * depth)

        edges = {}
        for t, r in zip(tris, tag):
            if r >= 0 and self.regions[r][4]:
                r = -2
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                edges.setdefault((min(a, b), max(a, b)), []).append((r, a, b))
            if r != -2:
                out.tri([moved(i, r) for i in t], N[t], base if r < 0 else self.regions[r][1])
        for sides in edges.values():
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


# ---------------------------------------------------------------- wheels

def wheel_skin(width):
    """Forged right-hand wheel with V spokes, brake disc and tyre."""
    s = Skin()
    h, R, rim = width / 2, HUB_Z, .264
    tyre = [(-h * .80, rim - .012), (-h * .96, rim + .012), (-h, rim + .042), (-h * .955, R - .026), (-h * .86, R - .008), (-h * .70, R - .001)]
    for c in (-.45, 0, .45):
        g = .0045
        tyre += [(h * c - g, R), (h * c - g * .6, R - .007), (h * c + g * .6, R - .007), (h * c + g, R)]
    tyre += [(h * .70, R - .001), (h * .86, R - .008), (h * .955, R - .026), (h, rim + .042), (h * .985, rim + .030),
             (h * .96, rim + .012), (h * .84, rim - .012)]
    s.add(lathe(tyre, "rubber", 56), 42)
    f = h * .86
    s.add(lathe([(-f, .262), (-f + .012, .246), (f - .055, .238), (f - .022, .245), (f - .006, .255), (f + .004, .259), (f + .006, .264),
                 (f - .004, .268)], "rim", 56), 30)
    s.add(lathe([(f - .056, .2385), (f - .10, .236), (-f + .02, .240)], "paint_dark", 36))

    face = lambda r: f - .012 - .050 * (1 - smooth(.03, .25, r)) ** 1.2
    n = 7
    for k in range(n):
        mid = 2 * math.pi * k / n + math.pi / 2
        for sgn in (-1, 1):
            for w0, w1, lift, thick, m in ((.021, .015, 0, .030, "paint_dark"), (.0135, .0080, .004, .012, "rim")):
                rings = []
                for r in (.052, .095, .150, .205, .2445):
                    t = (r - .052) / .1925
                    ang = mid + sgn * (.085 + .200 * t ** .85)
                    wd = w0 + (w1 - w0) * t + .006 * max(0, t - .8) / .2
                    x = float(face(r)) + lift
                    c, u = np.array([0, math.cos(ang), math.sin(ang)]) * r, np.array([0, -math.sin(ang), math.cos(ang)])
                    e = np.array([1.0, 0, 0])
                    b = .004
                    prof = [(-wd, x - thick), (-wd, x - b), (-wd + b, x), (wd - b, x), (wd, x - b), (wd, x - thick)]
                    rings.append([c + u * q + e * y for q, y in prof])
                ob = nl.loft(rings, m, closed_ring=False, caps=False)
                s.add(outward(ob), 30)
    hub = float(face(.05))
    s.add(lathe([(hub - .035, .066), (hub - .004, .066), (hub + .001, .061), (hub + .001, .036), (hub + .008, .033), (hub + .010, .028),
                 (hub + .010, .0001)], "paint_dark", 28))
    for k in range(5):
        t = 2 * math.pi * (k + .5) / 5
        s.add(lathe([(hub, .0075), (hub + .006, .0075), (hub + .007, .006), (hub + .003, .0001)], "chrome", 6,
                    (0, .049 * math.cos(t), .049 * math.sin(t))))
    s.add(lathe([(-.045, .115), (-.045, .196), (-.018, .196), (-.018, .115)], "steel", 40), 20)
    s.add(lathe([(-.045, .118), (.020, .112), (.024, .105), (.024, .0001)], "steel_dark", 32), 25)
    return s


def wheel_node(skin, name, at):
    ob = skin.object(name)
    ob.location = at
    return ob


# ---------------------------------------------------------------- exterior

def arc(y, r, a0, a1, n):
    return [(y + r * math.cos(t), HUB_Z + r * math.sin(t)) for t in np.radians(np.linspace(a0, a1, n))]


def trim_body(sheet):
    t = Trim(sheet)
    uv = lambda pts, step=.12: spline(pts, step)

    # Glasshouse: one dark canopy between painted cant rails.
    t.area([(10.62, 0), *uv([(10.62, 0), (10.62, 3), (10.66, 4.6), (10.9, 5.55)]), *uv([(11.25, 5.35), (11.2, 4.4), (11.12, 3), (11.12, 0)])], "trim", .012)
    edge = uv([(11.12, 3.52), (12, 3.50), (13, 3.46), (14, 3.44), (15, 3.42), (16, 3.36), (17, 3.18), (17.6, 2.95)])
    canopy = [(11.12, 0), *uv([(11.12, 0), (11.12, 3.52)]), *edge[1:], *uv([(17.6, 2.95), (17.86, 2.5), (17.95, 1.5), (17.98, 0)], .1)[1:]]
    t.area(canopy, "glass")
    t.line(uv([(11.12, 3.52), *edge[1:], (17.86, 2.5), (17.95, 1.5), (17.98, 0)]), .009, depth=.005)
    for u in (13.12, 15.55):
        t.line(uv([(u, 0), (u - .02, 1.6), (u - .1, 3.44)]), .006, depth=.005)
    dlo = [*uv([(11.42, 5.70), (11.62, 5.05), (11.95, 4.62), (12.5, 4.42), (13.2, 4.36), (14, 4.36), (15, 4.42), (15.8, 4.62), (16.45, 5.02), (16.95, 5.55)]),
           *uv([(16.90, 5.72), (16.4, 5.86), (15.6, 5.92), (14, 5.93), (12.5, 5.93), (11.6, 5.90)])]
    t.area(dlo, "glass")
    t.line(dlo, .011, depth=.003, closed=True)
    t.line(uv([(14.62, 4.40), (14.52, 5.1), (14.46, 5.92)]), .030, "piano", .001)
    t.line(uv([(12.02, 4.62), (12.05, 5.2), (12.07, 5.92)]), .014, "piano", .001)

    t.area(uv([(15.72, 0), (15.71, 1.2)]).tolist() + uv([(15.78, 1.2), (15.79, 0)]).tolist(), "lamp_brake", -.002)

    # Shut lines.
    lower = t.side([*spline([(.555, .790), (.590, .68), (.610, .50), (.605, .36)], .03), *rounded([(.605, .36), (.58, .272), (.46, .274)], [0, .05, 0], 5)[1:],
                    *dense([(.40, .275), (-.42, .294)], .06), *rounded([(-.46, .295), (-.64, .299), (-.71, .44)], [0, .10, 0], 5),
                    *spline([(-.71, .44), (-.765, .55), (-.785, .68), (-.765, .80)], .03)[1:]])
    u0, u1 = lower[0], lower[-1]
    t.line([*uv([(11.58, 5.94), (11.40, 6.5), u0], .2)[:-1], *lower, *uv([u1, (u1[0] + .03, 6.7), (u1[0] + .05, 5.95)], .2)[1:]], .007, depth=.010)
    t.line(uv([(10.62, 5.05), (9.5, 5.30), (8.5, 5.45), (7.5, 5.55), (6.7, 5.62), (6.0, 5.60), (5.60, 5.35), (5.38, 4.7), (5.30, 3.5), (5.27, 1.5), (5.26, 0)]), .007, depth=.010)
    t.line(uv([(16.75, 3.30), (17.3, 3.62), (18.0, 4.15), (18.7, 4.85), (19.4, 5.62), (20.4, 6.25), (21.3, 6.55)]), .007, depth=.010)
    t.line(t.nose(spline([(1.06, .605), (1.085, .50), (1.09, .40), (1.10, .30)], .03)), .005)
    vent = t.uv([(9.62, 3.05), (9.55, 3.6), (9.30, 4.15), (8.55, 4.30), (8.62, 3.9), (9.0, 3.5), (9.3, 3.05)])
    t.area(vent, "trim", .022)
    handle = rounded([(-.30, .728), (-.30, .752), (-.50, .758), (-.50, .734)], .010, 3)
    t.line(t.side(dense(handle, .03, True)), .0035, depth=.004, closed=True)

    # Dark lower body: sill, front chin and rear valance form one band around the car.
    lo = t.side(dense([(1.30, .244), (1.05, .244), (-.90, .286), (-1.15, .286)], .06))
    t.area([*lo, (lo[-1][0], sheet.n), (lo[0][0], sheet.n)], "trim", .004)
    lo = t.nose(dense([(0, .188), (.60, .188), (1.0, .210), (1.20, .244), (1.35, .244)], .05))
    t.area([*lo, (lo[-1][0], sheet.n), (0, sheet.n), (0, 0)], "trim", .004)
    t.area(t.side(dense(rounded([(.985, .640), (.945, .655), (.905, .385), (.930, .370)], .012, 3), .03, True)), "trim", .030)

    # Nose: light blade, lamp housing, intakes.
    t.area(t.nose([(0, .580), *spline([(0, .580), (.40, .584), (.72, .593), (.99, .612)], .04)[1:],
                   *spline([(1.01, .600), (.985, .565), (.93, .508), (.82, .478), (.66, .482), (.57, .520), (.49, .541), (.2, .546), (0, .546)], .04)]),
           "piano", .030, "trim")
    t.area(t.nose([*dense([(0, .570), (.42, .574), (.70, .582), (.88, .5925)], .05), *dense([(.88, .5855), (.70, .574), (.42, .565), (0, .561)], .05)]), "lamp_head", .005, "trim")
    t.area(t.nose([*dense([(.895, .5935), (.985, .6035)], .03), *dense([(.970, .586), (.895, .576)], .03)]), "lamp_turn_r", .005, "trim")
    t.area(t.nose(dense([(0, .400), (.40, .400), (.53, .372), (.60, .232), (0, .222)], .05)), "trim", 0, "trim", push=(0, -.12, 0))
    t.area(t.nose(dense(rounded([(.815, .440), (.965, .428), (.925, .248), (.690, .236), (.715, .268), (.820, .300)], [.02, .015, .02, .015, .012, .03], 4), .04, True)), "trim", 0, "trim", push=(-.03, -.09, 0))

    # Tail: gloss band with razor lamp, brake blocks and indicators.
    t.area(t.tail([(0, .856), *spline([(0, .856), (.5, .845), (.85, .820), (1.12, .775)], .04)[1:], *spline([(1.12, .762), (.95, .743), (.6, .742), (0, .748)], .04)]),
           "piano", .014, "trim")
    t.area(t.tail([*dense([(0, .832), (.5, .822), (.85, .801), (1.075, .773)], .04), *dense([(1.075, .765), (.85, .791), (.5, .812), (0, .822)], .04)]), "lamp_tail", .004, "trim")
    for k in range(9):
        a = .335 + k * .050
        t.area(t.tail(dense([(a, .752), (a + .036, .752), (a + .046, .797 - .010 * k / 8), (a + .010, .799 - .010 * k / 8)], .03, True)), "lamp_brake", .006, "trim")
    t.area(t.tail(dense([(.800, .752), (.96, .752), (1.045, .7575), (.94, .7705), (.810, .785)], .04, True)), "lamp_turn_r", .006, "trim")

    # Lower bumper.
    t.area(t.tail([(0, .648), *dense(rounded([(0, .648), (.262, .648), (.228, .468), (0, .468)], [0, .02, .02, 0], 4)[1:-1], .05), (0, .468)]), "paint_dark", .024)
    lo = t.tail(dense([(0, .415), (.40, .415), (.62, .372), (.80, .305), (1.0, .252), (1.30, .256), (1.45, .256)], .05))
    t.area([*lo, (lo[-1][0], sheet.n), (sheet.m, sheet.n), (sheet.m, 0)], "trim", .004)
    lo = t.tail(dense([(0, .372), (.37, .372), (.56, .335), (.70, .262)], .05))
    t.area([*lo, (sheet.m, lo[-1][1]), (sheet.m, 0)], "trim", 0, "trim", push=(0, .16, 0))
    t.area(t.tail(dense(rounded([(1.000, .610), (1.022, .605), (1.010, .37), (.955, .355)], .010, 3), .03, True)), "trim", .025)

    # Wheel openings.
    for y in (AXLE_F, AXLE_R):
        ring = t.side(arc(y, ARCH_R, -32, 212, 60))
        t.area([(ring[0][0], sheet.n), *ring, (ring[-1][0], sheet.n)], "trim", drop=True)
        for k, dr in enumerate((.010, .022, .040, .068, .105, .150, .200)):
            a = 1.6 * (k % 2)
            pts = [q for q in arc(y, ARCH_R + dr, -24 + a, 204 + a, 56 - 4 * k) if q[1] < .74 and -2.0 < q[0] < 2.0]
            t.guides.append(t.side(pts))
    return t


def arch_parts(sheet, y):
    """Lip, returned flange and liner of one wheel opening (right side)."""
    out = []
    pts = []
    for (yy, z) in arc(y, ARCH_R, -30, 210, 56):
        h = sheet.cast((3, yy, z), (-1, 0, 0))
        if h is not None:
            pts.append((sheet.at(h)[0][0], yy, z))
    ring = lambda dx, r: [(p[0] + dx, y + (p[1] - y) * r / ARCH_R, HUB_Z + (p[2] - HUB_Z) * r / ARCH_R) for p in pts]
    lip = nl.loft([ring(-.0005, ARCH_R + .001), ring(.0035, ARCH_R - .001), ring(.0035, ARCH_R - .006), ring(-.004, ARCH_R - .010), ring(-.035, ARCH_R - .010)],
                  "paint", closed_ring=False, caps=False)
    out.append(lip)
    flat = lambda x, r: [(x, y + (p[1] - y) * r / ARCH_R, HUB_Z + (p[2] - HUB_Z) * r / ARCH_R) for p in pts]
    out.append(nl.loft([ring(-.035, ARCH_R - .010), flat(.80, ARCH_R + .02), flat(.56, ARCH_R + .02), flat(.56, .02)], "trim", closed_ring=False, caps=False))
    for ob in out:
        me = ob.data
        c = Vector((.75, y, HUB_Z))
        inward = sum(1 if (c - f.center).dot(f.normal) > 0 else -1 for f in me.polygons)
        if inward < 0:
            me.flip_normals()
    return out


def turned(ob, at, axis):
    """Aim a part built along +X at `axis` and move it to `at`."""
    ob.matrix_world = Matrix.Translation(Vector(at)) @ Vector(axis).to_track_quat("X", "Z").to_matrix().to_4x4()
    return nl.apply(ob)


def mirror_right():
    """Door mirror: slim pod on a blade stalk."""
    outline = rounded([(.958, .858), (1.116, .866), (1.140, .896), (1.130, .938), (1.024, .948), (.954, .928)], [.022, .030, .030, .034, .05, .024], 4)
    c = outline.mean(0)

    def ring(y, k):
        return [(c[0] + (x - c[0]) * k, y - .28 * (c[0] + (x - c[0]) * k - .952), c[1] + (z - c[1]) * k) for x, z in outline]

    n = len(outline)
    shell = outward(nl.loft([ring(.462, .95), ring(.455, .975), ring(.458, .995), ring(.470, 1), ring(.505, .985), ring(.535, .92), ring(.557, .79), ring(.571, .58),
                             ring(.578, .32), ring(.580, .05)], "paint"))
    shell.data.materials.append(nl.mat("piano"))
    for f in shell.data.polygons:
        i = f.index % n
        if f.index < n * 2 or outline[i][1] < .879 and outline[(i + 1) % n][1] < .879:
            f.material_index = 1
    glass = face(nl.mesh(ring(.4615, .955), [tuple(range(n))], "glass"), (.9, -5, .9))
    stalk = strip(spline([(.850, .499, .770), (.895, .498, .808), (.930, .496, .833), (.968, .493, .850), (1.030, .488, .866)], .02),
                  [(-.036, -.009), (.026, -.009), (.040, 0), (.026, .009), (-.036, .009)], "piano", up=(-.6, 0, .8))
    turn = strip([(1.025, .5385, .884), (1.075, .513, .886), (1.115, .478, .890), (1.131, .455, .894)], [(-.004, -.0022), (.004, -.0022), (.004, .0022), (-.004, .0022)], "lamp_turn_r")
    return [shell, glass, stalk, turn]


def plate_y(sheet):
    return float(sheet.at(sheet.cast((.10, -5, .56), (0, 1, 0)))[0][1]) + .020


def exterior_parts(sheet):
    """Right-hand and centre parts that sit on the sheet; everything is mirrored afterwards."""
    parts = mirror_right()
    add = parts.append
    for y in (AXLE_F, AXLE_R):
        parts += arch_parts(sheet, y)

    # Splitter, sill blade and rear lip wrap the bottom edge.
    blade = [(-.012, .007), (.14, .007), (.14, -.007), (-.006, -.005), (-.014, .001)]
    add(strip([(*FRONT.at(s, -.004 * (1 - smooth(1.0, 1.12, s))), .134) for s in np.linspace(0, 1.12, 26)], blade, "trim"))
    ys = np.linspace(1.045, -.905, 24)
    plan = [(sheet.at(sheet.cast((3, y, .20), (-1, 0, 0)))[0][0], y) for y in ys]
    add(strip([(x + .020 * smooth(0, .12, min(y + .905, 1.045 - y)), y, .150 + .006 * smooth(.5, -.9, y)) for x, y in plan], blade, "trim"))

    # Brake calipers stay with the body so they do not spin.
    for y, x, a0 in ((AXLE_F, .838, 150), (AXLE_R, .832, 30)):
        ring = []
        for a in np.radians(np.linspace(a0 - 27, a0 + 27, 9)):
            f = 1 - .5 * abs(math.degrees(a) - a0) / 27 * .35
            ring.append([(x + dx, y + r * math.cos(a), HUB_Z + r * math.sin(a)) for dx, r in
                         ((-.075, .118), (-.004, .118), (.008, .130), (.008, .118 + .080 * f), (-.004, .211 * (.94 + .06 * f)), (-.075, .211 * (.94 + .06 * f)))])
        add(outward(nl.loft(ring, "paint")))

    # Projector lamps.
    for s, z in ((.690, .519), (.825, .522)):
        x, y = FRONT.at(s)
        at, axis = Vector((x, y - .055, z)), (.10, 1, 0)
        add(turned(lathe([(-.03, .025), (.006, .0255), (.010, .0245), (.010, .0215), (.002, .0200)], "chrome", 24), at, axis))
        add(turned(lathe([(.001, .0202), (.007, .0150), (.010, .0080), (.011, .0001)], "lamp_head", 20), at, axis))

    # Wipers.
    base, tip = sheet.at([(11.02, .9), (11.16, 3.25)]) + np.array([0, .006, .010])
    add(strip([base, base + (tip - base) * .5 + np.array([0, 0, .006]), tip], [(-.008, -.004), (.008, -.004), (.003, .006), (-.003, .006)], "trim"))

    # Intake slats.
    for z in (.262, .305, .348):
        end = .555 - (z - .25) * .35
        add(strip([(*FRONT.at(s, .040), z) for s in np.linspace(0, end, 12)], [(0, -.004), (.035, -.004), (.035, .004), (0, .004), (-.006, 0)], "piano"))

    # Plate, diffuser fins and ramp, underbody.
    y = plate_y(sheet)
    add(nl.box((.305, .008, .152), (0, y, .558), "plate", .003, 1))
    for x in (.11, .27, .43):
        fin = [(-2.290 + .10 * x, .365), (-2.325 + .10 * x, .235), (-2.300 + .10 * x, .190), (-1.85, .150), (-1.85, .20), (-2.10, .365)]
        add(nl.bevel(outward(nl.mesh([(x + sx * .004 + (.30 - z) * .10, yy, z) for sx in (-1, 1) for yy, z in fin],
                                     [(0, 1, 2, 3, 4, 5), (11, 10, 9, 8, 7, 6)] + [(i, (i + 1) % 6, 6 + (i + 1) % 6, 6 + i) for i in range(6)], "piano")), .002, 1))
    blade = [(-.030, -.006), (.050, -.006), (.050, .004), (-.022, .006), (-.034, .001)]
    path = [(*REAR.at(s, .060), z) for s, z in zip(np.concatenate([np.linspace(0, .56, 10), [.61, .66, .71, .76]]), [.186] * 10 + [.189, .197, .211, .232])]
    add(strip(path[::-1], blade, "trim"))
    ramp = [(-2.13, .262), (-2.02, .212), (-1.86, .160), (-1.70, .150), (-.90, .148), (1.04, .148), (1.90, .148), (2.24, .150)]
    wide = [.60, .66, .70, .62, .62, .62, .62, .46]
    add(nl.mesh([(x, y, z) for (y, z), w in zip(ramp, wide) for x in (0, w)], [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(7)], "trim"))
    add(nl.mesh([(.62, -.93, .149), (.88, -.93, .149), (.88, 1.06, .149), (.62, 1.06, .149)], [(0, 3, 2, 1)], "trim"))
    return parts


def gt90():
    sheet = Sheet(body_net(), flare)
    t = trim_body(sheet)
    nu = [2, 2, 2, 2, 2, 3, 4, 4, 5, 3, 2, 4, 5, 5, 5, 5, 5, 5, 4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2]
    nv = [2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 2, 3, 3, 2, 2]
    s = t.build("paint", nu, nv)
    for ob in exterior_parts(sheet):
        s.add(ob)
    m = s.mirrored()
    for k in ("p", "n", "m", "uv"):
        getattr(s, k).extend(getattr(m, k))
    # Lettering cannot be mirrored, so the plate face joins afterwards.
    y = plate_y(sheet) - .0045
    s.add(nl.panel([(-.150, y, .484), (.150, y, .484), (.150, y, .632), (-.150, y, .632)], "plate_own"))
    wheels = []
    for axle, y, x, width in (("f", AXLE_F, .838, .255), ("r", AXLE_R, .832, .285)):
        skin = wheel_skin(width)
        wheels += [wheel_node(skin.mirrored(), f"wheel_{axle}l", (-x, y, HUB_Z)), wheel_node(skin, f"wheel_{axle}r", (x, y, HUB_Z))]
    body = s.object("gt90_LOD0")
    lamps = []
    for x, turn in ((-1, "turn_l"), (1, "turn_r")):
        out = Vector((.25 * x, 1, 0)).normalized()
        back = Vector((.35 * x, -1, 0)).normalized()
        fx, fy = FRONT.at(.757)
        lamps.append(nl.emit("head", (x * fx, fy, .520), .24, out))
        rx, ry = REAR.at(.55)
        lamps.append(nl.emit("tail", (x * rx, ry + .05, .795), .60, (0, -1, 0)))
        fx, fy = FRONT.at(.94)
        rx, ry = REAR.at(.92)
        lamps.append(nl.emit(turn, (x * fx, fy, .590), .10, out))
        lamps.append(nl.emit(turn, (x * rx, ry + .04, .766), .22, back))
    return nl.asset("gt90", body, nodes=wheels, emitters=lamps)


# ---------------------------------------------------------------- cockpit
# Laid out from the driver's eye: the dash edge, light line, cluster and wheel rim each get their own band of
# the lower third of a 62 degree frame, and nothing taller than the light line stands in front of it.

EYE = Vector((-.36, -.32, 1.04))
GLASS_LOW, GLASS_TOP = (.93, .7125), (.02, 1.222)
GLASS_HALF = (.80, .60)
WIPER_SWEEP = -1.5


def grid(rows, material, close=False):
    """Skin a grid of points given as rows; facing is fixed by the caller with `face`."""
    return nl.loft([[tuple(p) for p in r] for r in rows], material, closed_ring=close, caps=False)


def face(ob, towards):
    """Flip an open surface so most of it faces a point."""
    s = sum((Vector(towards) - f.center).dot(f.normal) * f.area for f in ob.data.polygons)
    if s < 0:
        ob.data.flip_normals()
    return ob


# Dash section at the centreline, windshield side first: (y, z, share of the wrap-around).
DASH = {
    "shelf": ("dash", [(.95, .640, 1), (.90, .690, 1), (.845, .7185, 1), (.79, .7275, 1), (.735, .7275, 1), (.7005, .7245, 1)]),
    "groove": ("trim", [(.7005, .7245, 1), (.6985, .7175, 1), (.6865, .7175, 1), (.6845, .7225, 1)]),
    "pad": ("dash_soft", [(.6845, .7225, 1), (.676, .7255, 1), (.655, .7265, .99), (.60, .7235, .96), (.54, .7145, .92), (.485, .6975, .88), (.452, .675, .86), (.440, .652, .85), (.447, .638, .85), (.462, .633, .85)]),
    "slot": ("trim", [(.462, .633, .85), (.500, .630, .85), (.500, .606, .85), (.452, .603, .85)]),
    "lower": ("dash", [(.438, .600, .85), (.428, .590, .85), (.420, .560, .84), (.424, .500, .82), (.450, .400, .80), (.490, .250, .80)]),
}


def wrap_dash(x, y, z, share):
    """Bend the straight dash section towards the doors."""
    k = abs(x) / .80
    return (x, y - share * (.050 * k ** 2 + .150 * k ** 3.4), z - .012 * k ** 2)


def dash():
    xs = np.concatenate([-np.linspace(.815, .04, 26), [0], np.linspace(.04, .815, 26)])
    parts = []
    for name, (material, pts) in DASH.items():
        p = np.array(pts) if name in ("groove", "slot") else spline(pts, .012)
        parts.append(face(grid([[wrap_dash(x, *q) for q in p] for x in xs], material), (0, -.6, 1.6)))
    # Slim metal lip under the slot, louvres inside it, defroster slit on the shelf.
    lip = [wrap_dash(x, .4455, .6015, .85) for x in xs]
    parts.append(strip(lip, [(-.008, -.0022), (.008, -.0022), (.008, .0022), (-.008, .0022)], "rim"))
    for y, z in ((.466, .6115), (.472, .6205)):
        parts.append(strip([wrap_dash(x, y, z, .85) for x in xs], [(-.012, -.0012), (.012, -.0012), (.012, .0012), (-.012, .0012)], "steel_dark"))
    seam = spline(DASH["pad"][1], .012)
    a, b = seam[np.argmin(np.abs(seam[:, 0] - .505))], seam[np.argmin(np.abs(seam[:, 0] - .490))]
    run = np.arange(-.77, .77, .0125)
    for x in run:
        p, q = (np.array(wrap_dash(v, *((a + b) / 2))) for v in (x, x + .008))
        d = (q - p) / np.linalg.norm(q - p)
        s, h = np.array([0, .0007, .0005]), np.array([0, -.0006, .0010])
        parts.append(outward(nl.mesh([p - s, q - s, q + s, p + s, p + d * .001 + h, q - d * .001 + h], [(0, 1, 5, 4), (3, 4, 5, 2), (0, 4, 3), (1, 2, 5)], "steel_dark")))
    slit = [wrap_dash(x, .790, .7282, 1) for x in np.linspace(-.62, .62, 40)]
    parts.append(strip(slit, [(-.007, -.002), (.007, -.002), (.007, .0006), (-.007, .0006)], "trim"))
    return parts


def door(side):
    """Door top, card and armrest on one side, plus the sail panel at the pillar foot."""
    prof = [(.905, .770), (.900, .800), (.880, .812), (.850, .812), (.826, .806), (.812, .790), (.806, .765), (.802, .7395), (.803, .728),
            (.800, .715), (.790, .690), (.772, .665), (.748, .640), (.735, .612), (.742, .585), (.775, .560), (.790, .500), (.790, .300)]
    p = spline(prof, .014)
    ys = np.concatenate([np.linspace(1.00, .30, 17), np.linspace(.22, -.80, 9)])
    rise = lambda y: -.012 * smooth(.20, .55, y) - .090 * smooth(.45, 1.0, y) + .012 * (1 - smooth(-.6, .2, y))
    out = []
    cut = [i for i, (x, z) in enumerate(p) if z >= .725][-1]
    for lo, hi, m in ((0, cut, "dash"), (cut, len(p) - 1, "dash_soft")):
        out.append(face(grid([[(side * x, y, z + rise(y) * smooth(.45, .70, z)) for x, z in p[lo:hi + 1]] for y in ys], m), (0, -.1, 1.0)))
    # Sail panel closes the corner between pillar foot and door top.
    low = [(y, .806 + rise(y)) for y in np.linspace(.44, .98, 12)]
    foot = [(y, .806 + float(rise(.44)) + .058 * smooth(0, .7, k) - .15 * smooth(.55, 1.2, k)) for k, y in zip(np.linspace(0, 1, 12), np.linspace(.44, .98, 12))]
    out.append(face(grid([[(side * .845, y, z - .01), (side * .838, y, max(zz, z - .01))] for (y, z), (_, zz) in zip(low, foot)], "trim"), (0, 0, 1)))
    # Pull and window switches.
    for k in range(2):
        out.append(nl.box((.020, .034, .006), (side * .752, .02 - .046 * k, .662), "piano", .002, 1))
    return out


def light_line():
    """One unbroken ambient strip: door, dash, door. U runs along it."""
    half = [wrap_dash(x, .6925, .7215 + .0045 * float(smooth(.55, .78, x)), 1) for x in np.linspace(0, .762, 34)]
    half += [(.7830, .4960, .7155), (.7945, .4700, .7168), (.7990, .4350, .7182), (.7998, .38, .7206), (.8000, .30, .7240), (.8005, .15, .7300), (.8005, -.05, .7345), (.8005, -.35, .7400), (.8005, -.75, .7440)]
    r = spline(half, .03)
    path = np.concatenate([(r * [-1, 1, 1])[:0:-1], r])
    ob = strip(path, [(-.0022, -.0022), (.0022, -.0022), (.0022, .0022), (-.0022, .0022)], "ambient_strip")
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    run /= run[-1]
    layer = ob.data.uv_layers.new(name="UVMap")
    for f in ob.data.polygons:
        for li, vi in zip(f.loop_indices, f.vertices):
            layer.data[li].uv = (run[min(vi // 4, len(run) - 1)], (vi % 4) // 2)
    return ob


def display(name, centre, size, yaw, pitch, frame=.007, depth=.013):
    """Thin glass panel facing the driver, with a UV 0..1 screen."""
    m = Matrix.Translation(centre) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(pitch, 4, "X")
    w, h = size[0] / 2, size[1] / 2
    outline = rounded([(-w - frame, -h - frame), (w + frame, -h - frame), (w + frame, h + frame), (-w - frame, h + frame)], .016, 5)
    b = .0025
    rings = [[(x * k, y, z * k2) for x, z in outline] for y, k, k2 in
             ((0, 1 - b / w, 1 - b / h), (b, 1, 1), (depth, 1, 1), (depth + .010, .86, .80))]
    body = outward(nl.loft(rings, "piano"))
    scr = nl.panel([(-w, -.0006, -h), (w, -.0006, -h), (w, -.0006, h), (-w, -.0006, h)], name)
    out = []
    for ob in (body, scr):
        ob.data.transform(m)
        out.append(ob)
    return out, m


def displays():
    parts, m = display("screen_cluster", Vector((-.36, .425, .7435)), (.306, .078), 0, math.radians(-14))
    parts.append(outward(nl.loft([[m @ Vector((x * k, .018 + dy, z)) for x, dy in ((-.05, 0), (.05, 0), (.05, .02), (-.05, .02))]
                                  for k, z in ((1, .01), (1.0, -.03), (1.35, -.075))], "piano")))
    more, m = display("screen_center", Vector((.115, .405, .7075)), (.372, .158), math.radians(-11), math.radians(-14))
    parts += more
    parts.append(outward(nl.loft([[m @ Vector((x * k, .020 + dy, z)) for x, dy in ((-.07, 0), (.07, 0), (.07, .05), (-.07, .05))]
                                  for k, z in ((1, .02), (1, -.05), (1.2, -.095))], "piano")))
    return parts


def rim_path(n=72):
    """Steering rim centreline in its own plane: squared-off circle with a flat bottom."""
    out = []
    for a in np.arange(n) * 2 * math.pi / n:
        c, s = math.cos(a), math.sin(a)
        x, z = .183 * math.copysign(abs(c) ** .90, c), .158 * math.copysign(abs(s) ** .90, s)
        out.append((x, z))
    p = np.array(out)
    p[:, 1] = np.where(p[:, 1] < -.112, -.112 - (-.112 - p[:, 1]) * .28, p[:, 1])
    return p


def steering():
    s = Skin()
    p = rim_path()
    n = len(p)
    rings = []
    for i in range(n):
        c = np.array([p[i][0], 0, p[i][1]])
        d = p[(i + 1) % n] - p[i - 1]
        d /= np.linalg.norm(d)
        o = np.array([d[1], 0, -d[0]])
        a = math.degrees(math.atan2(p[i][1], abs(p[i][0])))
        grip = math.exp(-((a - 27) / 13) ** 2)
        thick, deep = .0142 + .0035 * grip, .0165 + .0045 * grip
        rings.append([tuple(c + o * (math.cos(t) * thick - .004 * grip) + np.array([0, 1, 0]) * (math.sin(t) * deep - .003 * grip))
                      for t in np.arange(14) * 2 * math.pi / 14])
    rings.append(rings[0])
    rim = outward(nl.loft(rings, "leather", caps=False))
    s.add(rim, 60)
    # Thin inlay round the inside of the rim.
    inlay = []
    for i in range(n + 1):
        q = p[i % n]
        c = np.array([q[0], 0, q[1]])
        o = -c / np.linalg.norm(c)
        inlay.append([tuple(c + o * r + np.array([0, y, 0])) for r, y in ((.0122, -.006), (.0150, -.0045), (.0150, .0015), (.0122, .003))])
    s.add(outward(nl.loft(inlay, "piano", caps=False)), 30)
    # Hub.
    hub = rounded([(-.066, -.046), (.066, -.046), (.074, .030), (.050, .050), (-.050, .050), (-.074, .030)], .022, 5)
    s.add(outward(nl.loft([[(x * k, y, z * k) for x, z in hub] for y, k in ((-.030, .60), (-.029, .84), (-.022, .96), (-.010, 1), (.030, .92))], "leather")), 34)
    s.add(outward(nl.loft([[(x * k * .22, y, z * k * .20) for x, z in hub] for y, k in ((-.0308, .62), (-.0304, .7), (-.029, .7))], "rim")), 34)
    # Side spokes with thumb pods, forked lower spoke.
    for sx in (-1, 1):
        arm = lambda pts, m: s.add(outward(nl.loft([[(sx * x, y + dy, z + dz * h) for dy, dz in ((-.006, -1), (-.009, -.55), (-.009, .55), (-.006, 1), (.006, .8), (.006, -.8))]
                                                    for x, y, z, h in pts], m)), 34)
        arm([(.060, -.012, .004, .026), (.095, -.008, .010, .019), (.130, -.004, .016, .015), (.174, .001, .022, .014)], "piano")
        arm([(.100, -.0155, .011, .0125), (.112, -.0150, .013, .0125), (.134, -.0110, .017, .0110), (.146, -.0080, .019, .0095)], "dash")
        s.add(outward(nl.loft([[(sx * (.123 + r * math.cos(t)), y, .0148 + r * math.sin(t)) for t in np.arange(14) * 2 * math.pi / 14]
                               for y, r in ((-.024, .0050), (-.025, .0062), (-.018, .0066))], "rim")), 34)
        s.add(outward(nl.loft([[(sx * (x + dx * w), y + dy, z) for dx, dy in ((-1, -.005), (1, -.005), (1, .005), (-1, .005))]
                               for x, y, z, w in ((.030, -.004, -.040, .010), (.034, 0, -.080, .008), (.040, .001, -.114, .009))], "piano")), 34)
        s.add(outward(nl.loft([[(sx * x, .030 + dy, z + dz) for dy, dz in ((-.002, -h), (.002, -h), (.002, h), (-.002, h))]
                               for x, z, h in ((.085, .020, .018), (.130, .034, .032), (.158, .046, .030))], "steel_dark")), 34)
    ob = s.object("steering")
    tilt = math.radians(22)
    ob.matrix_world = Matrix.Translation((-.36, .06, .6780)) @ Matrix.Rotation(-tilt, 4, "X")
    return ob


def column():
    """Shroud and stalks behind the wheel."""
    axis = lambda k: Vector((-.36, .06 + .927 * k, .6780 - .375 * k))
    parts = []
    ring = lambda k, w, h: [axis(k) + Vector((w * c, .375 * h * s_, .927 * h * s_)) for c, s_ in
                            ((math.copysign(abs(math.cos(t)) ** .7, math.cos(t)), math.copysign(abs(math.sin(t)) ** .7, math.sin(t))) for t in np.arange(20) * 2 * math.pi / 20)]
    parts.append(outward(nl.loft([ring(.035, .040, .016), ring(.045, .052, .024), ring(.12, .062, .030), ring(.40, .080, .040)], "dash")))
    for sx, drop in ((-1, .0), (1, .006)):
        a = axis(.085)
        parts.append(nl.tube([a + Vector((sx * .04, 0, .008)), a + Vector((sx * .10, -.012, .016 - drop)), a + Vector((sx * .165, -.030, .024 - drop))], [.0055, .0060, .0075], "piano", 10))
    return parts


def frame():
    """Pillars, header, headliner, side rails and mirror around the empty windshield opening."""
    parts = []
    (y0, z0), (y1, z1) = GLASS_LOW, GLASS_TOP
    lerp = lambda k: (GLASS_HALF[0] + (GLASS_HALF[1] - GLASS_HALF[0]) * k, y0 + (y1 - y0) * k, z0 + (z1 - z0) * k)
    spine = spline([lerp(-.10), lerp(.15), lerp(.4), lerp(.65), lerp(.88), (.617, .030, 1.2135), (.632, -.070, 1.2300), (.645, -.22, 1.2300), (.650, -.50, 1.215), (.650, -.90, 1.18)], .045)
    for side in (-1, 1):
        rings = []
        for i, c in enumerate(spine):
            d = Vector(spine[min(i + 1, len(spine) - 1)] - spine[max(i - 1, 0)]).normalized()
            out = (Vector((1, 0, 0)) - d * d.x).normalized()
            inn = d.cross(out)
            w = .060 + .030 * float(smooth(.50, .95, c[1]))
            q = rounded([(-.010, -.010), (-.010, .030), (.010, .052), (w - .010, .052), (w + .014, .020), (w + .014, -.012)], [.003, .014, .014, .018, .018, .003], 3)
            rings.append([Vector(c) + out * a + inn * b for a, b in q])
        ring_side = [[Vector((side * v.x, v.y, v.z)) for v in r] for r in rings]
        parts.append(outward(nl.loft(ring_side, "cabin")))
    # Header arches slightly, so its ends drop into the pillars.
    rows = []
    for x in np.linspace(-.64, .64, 29):
        k = abs(x) / .62
        dz, dy = -.010 * k ** 2.4, -.030 * k ** 2.2
        rows.append([(x, y1 + .030 + dy, z1 + .012 + dz), (x, y1 + .004 + dy, z1 - .004 + dz), (x, y1 - .012 + dy, z1 - .007 + dz), (x, y1 - .060 + dy, z1 - .006 + dz),
                     (x, y1 - .090 + dy, z1 + .004 + dz), (x, y1 - .30, z1 + .010 + dz), (x, y1 - .90, z1 - .010 + dz)])
    parts.append(face(grid(rows, "cabin"), (0, -.4, .5)))
    # Rear-view mirror and its foot.
    m = Matrix.Translation((.005, .105, 1.112)) @ Matrix.Rotation(math.radians(-19), 4, "Z") @ Matrix.Rotation(math.radians(4), 4, "X")
    out = rounded([(-.118, -.027), (.118, -.027), (.126, .029), (-.126, .029)], .020, 5)
    shell = outward(nl.loft([[m @ Vector((x * k, y, z * k)) for x, z in out] for y, k in ((0, .985), (.004, 1), (.018, .96), (.028, .72))], "piano"))
    glass = nl.mesh([m @ Vector((x * .965, -.0006, z * .90)) for x, z in out], [tuple(range(len(out)))], "glass")
    parts += [shell, face(glass, (-.3, -1, 1.1))]
    # Sensor pod between header and mirror.
    pod = []
    for k, w, h in ((-.04, .046, .018), (.04, .044, .020), (.10, .038, .021), (.145, .030, .019), (.17, .020, .012)):
        y, z = y1 + (y0 - y1) * k, z1 + (z0 - z1) * k
        pod.append([Vector((x * w, y - .49 * d, z - .87 * d)) for x, d in rounded([(-1, .004), (1, .004), (.86, h), (-.86, h)], .008, 3)])
    parts.append(outward(nl.loft(pod, "trim")))
    parts.append(nl.tube([(.005, .150, 1.128), (.005, .128, 1.118), (.005, .112, 1.112)], .010, "trim", 10))
    return parts


def outside():
    """What the driver sees of the car beyond the glass: cowl, hood sliver and the door mirrors."""
    rows = []
    hood = [(.985, .700), (.990, .7115), (1.00, .7155), (1.03, .7120), (1.15, .6880), (1.30, .6590), (1.50, .6110), (1.70, .5450), (1.90, .440)]
    for x in np.linspace(-.95, .95, 39):
        k = abs(x)
        lift = .010 * math.exp(-((k - .74) / .20) ** 2) - .004 * math.exp(-((k - .42) / .22) ** 2) - .10 * smooth(.80, .98, k)
        rows.append([(x, y - .13 * k ** 2.4, z + lift) for y, z in hood])
    parts = [face(grid(rows, "paint"), (0, 1.2, 3))]
    rows = [[(x, y - .13 * abs(x) ** 2.4, z) for y, z in ((.80, .650), (.90, .686), (.975, .698), (.995, .690))] for x in np.linspace(-.95, .95, 39)]
    parts.append(face(grid(rows, "trim"), (0, 1, 3)))
    for ob in mirror_right():
        nl.apply(ob)
        ob.data.transform(Matrix.Translation((0, -.02, .004)))
        left = nl.mirror_x(ob)
        if ob.data.materials[0].name == "lamp_turn_r":
            left.data.materials[0] = nl.mat("lamp_turn_l")
        parts += [ob, left]
    return parts


def console():
    top = spline([(.47, .52), (.40, .505), (.30, .470), (.10, .440), (-.30, .430), (-.75, .430)], .06)
    rows = [[(s * x, y, z + dz) for s, x, dz in ((-1, .135, -.20), (-1, .130, -.012), (-1, .118, 0), (-1, .062, .001), (1, .062, .001), (1, .118, 0), (1, .130, -.012), (1, .135, -.20))] for y, z in top]
    mid = [[(x, y, z + .0035) for x in (-.085, .085)] for y, z in top[2:]]
    floor = nl.mesh([(-.85, -.9, .24), (.85, -.9, .24), (.85, .6, .24), (-.85, .6, .24)], [(0, 1, 2, 3)], "cabin")
    return [face(grid(rows, "dash"), (0, 0, 2)), face(grid(mid, "piano"), (0, 0, 2)), floor]


def wiper(name, x, length):
    """Wiper in its own frame: X along the parked blade, Z out of the glass."""
    s = Skin()
    s.add(outward(nl.loft([[(r * math.cos(t), r * math.sin(t), z) for t in np.arange(16) * 2 * math.pi / 16] for r, z in ((.017, -.004), (.017, .016), (.014, .021), (.004, .022))], "trim")))
    arm = [(0, .015, .013), (.06, .021, .0115), (length * .30, .026, .0085), (length * .56, .025, .0060), (length * .60, .020, .0055)]
    s.add(outward(nl.loft([[(px, -.004 + y * w, z + dz) for y, dz in ((-1, -.003), (1, -.003), (.7, .004), (-.7, .004))] for px, z, w in arm], "trim")))
    a, b = length * .06, length
    body = [(a, .3), (a + .03, .9), (a + (b - a) * .3, 1), (a + (b - a) * .5, 1.1), (a + (b - a) * .7, 1), (b - .03, .9), (b, .3)]
    s.add(outward(nl.loft([[(px, -.004 + y, .009 + dz * k) for y, dz in ((-.0075, -.002), (-.003, .009), (.002, .010), (.0075, -.002))] for px, k in body], "trim")))
    s.add(outward(nl.loft([[(px, -.004 + y, z) for y, z in ((-.002, .008), (.002, .008), (.0008, .0006), (-.0008, .0006))] for px in np.linspace(a, b, 5)], "rubber")))
    ob = s.object(name)
    (y0, z0), (y1, z1) = GLASS_LOW, GLASS_TOP
    up = Vector((0, y1 - y0, z1 - z0)).normalized()
    normal = up.cross(Vector((1, 0, 0)))
    base = Vector((x, y0, z0)) + up * .018 + normal * .003
    rot = Matrix((Vector((1, 0, 0)), normal.cross(Vector((1, 0, 0))), normal)).transposed()
    ob.matrix_world = Matrix.Translation(base) @ rot.to_4x4()
    ob["sweep"] = WIPER_SWEEP
    return ob


def cockpit():
    s = Skin()
    for ob in [*dash(), *door(-1), *door(1), light_line(), *displays(), *column(), *frame(), *outside(), *console()]:
        s.add(ob, 40)
    (y0, z0), (y1, z1) = GLASS_LOW, GLASS_TOP
    marks = [nl.mark("eye", EYE)]
    for v, y, z, w in (("b", y0, z0, GLASS_HALF[0]), ("t", y1, z1, GLASS_HALF[1])):
        marks += [nl.mark(f"glass_{v}l", (-w, y, z)), nl.mark(f"glass_{v}r", (w, y, z))]
    return nl.asset("cockpit", s.object("cockpit_LOD0"), nodes=[steering(), wiper("wiper_l", -.66, .84), wiper("wiper_r", .14, .74), *marks])


if __name__ == "__main__":
    nl.build("player.glb", {"gt90": gt90, "cockpit": cockpit})
