"""Traffic fleet: sedan, ev, coupe, suv, pickup, van and semi.

A car is two wrapped surfaces. `Shell` is the lower body: a plan outline swept through rear, side and
front section profiles, trimmed by true circular wheel arches and closed by hood and deck. `Cabin` is the
greenhouse: rings from the belt to the roof whose columns are the pillars. Lamps, grilles, cladding and
shut lines are patches laid on those surfaces with their own thickness.

Only the right half (x > 0) is modelled. `Mesh.obj` mirrors it and swaps the turn-lamp side. The same code
runs twice: `far=True` picks coarse columns and drops the details nobody sees past 90 m.
"""
import math
import os
import sys
from bisect import bisect_right
from types import SimpleNamespace

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl  # noqa: E402

REAR, FRONT = (0, -1, 0), (0, 1, 0)


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def curve(points):
    """Monotone cubic through (x, y) control points: smooth, no overshoot, flat beyond the ends."""
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(len(xs) - 1)]
    m = [d[0], *(0 if a * b <= 0 else 2 * a * b / (a + b) for a, b in zip(d, d[1:])), d[-1]]

    def at(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = bisect_right(xs, x) - 1
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        return ((1 + 2 * t) * (1 - t) ** 2 * ys[i] + t * (1 - t) ** 2 * h * m[i]
                + t * t * (3 - 2 * t) * ys[i + 1] + t * t * (t - 1) * h * m[i + 1])
    return at


class Mesh:
    """Accumulates grids of the right-hand half of a vehicle."""

    def __init__(self):
        self.v, self.f, self.m = [], [], []

    def grid(self, rows, mat, keep=None):
        """Skin rows of points. Seen from outside, columns run left to right and rows bottom to top."""
        base, n = len(self.v), len(rows[0])
        self.v += [tuple(p) for row in rows for p in row]
        for j in range(len(rows) - 1):
            for i in range(n - 1):
                if keep and not keep(i, j):
                    continue
                a = base + j * n + i
                self.f.append((a, a + 1, a + n + 1, a + n))
                self.m.append(mat if isinstance(mat, str) else mat(i, j))

    def poly(self, points, mat):
        """Flat polygon, counter-clockwise seen from outside."""
        self.f.append(tuple(range(len(self.v), len(self.v) + len(points))))
        self.v += [tuple(p) for p in points]
        self.m.append(mat)

    def obj(self):
        n = len(self.v)
        v = self.v + [(-x, y, z) for x, y, z in self.v]
        f = self.f + [tuple(i + n for i in reversed(face)) for face in self.f]
        m = self.m + ["lamp_turn_l" if k == "lamp_turn_r" else k for k in self.m]
        names = sorted(set(m))
        me = bpy.data.meshes.new("part")
        me.from_pydata(v, [], f)
        for name in names:
            me.materials.append(nl.mat(name))
        for p, k in zip(me.polygons, m):
            p.material_index = names.index(k)
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-4)
        bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("part", me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


class Surface:
    """Something with `at(a, b, off)`. Patches are laid over it in its own (a, b) coordinates."""
    eps = 0.004
    seg = 0.12
    limit = None  # coordinate of the far centre line, where patches need no rim

    def normal(self, a, b):
        e = self.eps
        da = Vector(self.at(a + e, b)) - Vector(self.at(a - e, b))
        db = Vector(self.at(a, b + e)) - Vector(self.at(a, b - e))
        return da.cross(db).normalized()

    def lift(self, a, b, off):
        p = Vector(self.at(a, b))
        return p + self.normal(a, b) * off if off else p

    def patch(self, lo, hi, off, mat, edge=0.008, flat=False):
        """Raised panel between two matched polylines. Its rim is rounded and its sides reach the surface."""
        near = not self.far
        ts = [0.0]
        for i in range(len(lo) - 1):
            size = max(math.dist(lo[i], lo[i + 1]), math.dist(hi[i], hi[i + 1]))
            k = max(1, math.ceil(size / (self.seg if near else self.seg * 2)))
            ts += [i + (j + 1) / k for j in range(k)]

        def mix(line, t):
            i = min(int(t), len(line) - 2)
            return [lerp(a, b, t - i) for a, b in zip(line[i], line[i + 1])]

        if flat or not near:
            lift = off if near else off + 0.016  # clears the coarser body
            self.out.grid([[self.lift(*mix(line, t), lift) for t in ts] for line in (lo, hi)], mat)
            return
        span = max(math.dist(self.at(*mix(lo, t)), self.at(*mix(hi, t))) for t in ts)
        first = math.dist(self.at(*mix(lo, 0)), self.at(*mix(lo, ts[-1]))) or 1
        e, g = min(0.3, edge / max(span, 1e-3)), min(0.3 * ts[-1], edge / first * ts[-1])
        cols = [(0, off)] if lo[0][0] == 0 else [(0, -0.012), (0, off * 0.45), (g, off)]
        cols += [(t, off) for t in ts[1:-1] if g < t < ts[-1] - g]
        cols += [(ts[-1], off)] if lo[-1][0] == self.limit else [(ts[-1] - g, off), (ts[-1], off * 0.45), (ts[-1], -0.012)]
        k = max(1, math.ceil(span / (self.seg * 1.4)))
        rows = [(0, -0.012), (0, off * 0.45), *((lerp(e, 1 - e, i / k), off) for i in range(k + 1)), (1, off * 0.45), (1, -0.012)]
        self.out.grid([[self.lift(*[lerp(a, b, v) for a, b in zip(mix(lo, t), mix(hi, t))], min(h, k)) for t, k in cols] for v, h in rows], mat)

    def ribbon(self, path, width, off, mat, taper=(1, 1), flat=False):
        """Strip of constant or tapering width along a polyline, mitred at its corners."""
        lo, hi = [], []
        for i, p in enumerate(path):
            a, b = path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)]
            u = Vector((p[0] - a[0], p[1] - a[1])).normalized() if i else None
            w = Vector((b[0] - p[0], b[1] - p[1])).normalized() if i < len(path) - 1 else None
            t = (u or w) if not (u and w) else (u + w).normalized()
            half = width / 2 * lerp(*taper, i / (len(path) - 1))
            if u and w:
                half /= max(0.5, t.dot(u))
            n = Vector((-t.y, t.x)) * half
            lo.append((p[0] - n.x, p[1] - n.y))
            hi.append((p[0] + n.x, p[1] + n.y))
        self.patch(lo, hi, off, mat, edge=min(0.008, width * 0.25), flat=flat)

    def line(self, path, width=0.007):
        """Shut line."""
        if not self.far:
            path = [tuple(lerp(p, q, i / 3) for p, q in zip(a, b)) for a, b in zip(path, path[1:]) for i in range(3)] + [path[-1]]
            self.ribbon(path, width, 0.006, "trim", flat=True)

    def ring(self, a, b, r0, r1, off, mat, sides=24):
        """Round lamp or bezel: a raised annulus, or a disc when r0 is 0."""
        n = sides if not self.far else 8
        prof = [(r1, -0.01), (r1, off * 0.5), (r1 - 0.006, off), (r0 + 0.006 * (r0 > 0), off)]
        if r0:
            prof += [(r0, off * 0.5), (r0, -0.01)]
        if self.far:
            prof = [(r1, off + 0.016), (r0, off + 0.016)]
        self.out.grid([[self.lift(a + r * math.cos(2 * math.pi * k / n), b + r * math.sin(2 * math.pi * k / n), o)
                        for k in range(n + 1)] for r, o in prof], mat)


def coons(ring, n, height, blend=8):
    """Fill a half ring (rear centre, side, front centre; n columns per end) under the surface height(x, y)."""
    m = len(ring) - 1
    side, rear, front = ring[n:m - n + 1], ring[:n + 1], ring[m - n:][::-1]
    rows = []
    for j, s in enumerate(side):
        v = (s[1] - side[0][1]) / (side[-1][1] - side[0][1])
        h0, h1 = (1 - v) ** blend, v ** blend
        row = []
        for i in range(n + 1):
            u = lerp(rear[i][0] / rear[n][0], front[i][0] / front[n][0], v)
            x = u * s[0] + (1 - v) * (rear[i][0] - u * rear[n][0]) + v * (front[i][0] - u * front[n][0])
            y = s[1] + h0 * (rear[i][1] - side[0][1]) + h1 * (front[i][1] - side[-1][1])  # rows straighten away from the ends
            hu = u ** 4
            gap = lambda p: p[2] - height(p[0], p[1])
            z = height(x, y) + hu * gap(s) + h0 * (gap(rear[i]) - hu * gap(rear[n])) + h1 * (gap(front[i]) - hu * gap(front[n]))
            row.append((x, y, z))
        rows.append(row)
    return rows


class Shell(Surface):
    """Lower body. Patch coordinates are (s, z): s runs from the rear centre around the right side."""

    def __init__(self, spec, out, far):
        c = self.c = SimpleNamespace(**{"skin": {}, "sill": 0.22, "depth": (0.5, 0.7), "square": (2.8, 2.6), "flare": 0.0,
                                        "far_rows": (0, 2, 5, 9), "far_ends": 4, "breaks": (), "ends": 8, **spec})
        self.out, self.far = out, far
        # Coarse rows redefine the surface itself, so lamps stay on top of it at a distance.
        self.rows = c.far_rows if far else range(len(c.side))
        for name in ("rear", "side", "front"):
            setattr(c, name, [getattr(c, name)[i] for i in self.rows])
        self.hw, self.belt, self.crown = curve(c.width), curve(c.belt), curve(c.crown)
        y0, y1 = c.y
        d0, d1 = c.depth
        corner = lambda k, n: [(math.sin(t) ** (2 / k), 1 - math.cos(t) ** (2 / k)) for t in (math.pi / 2 * i / n for i in range(n + 1))]
        pts = [(self.hw(y0 + d0) * x, y0 + d0 * y) for x, y in corner(c.square[0], 48)]
        pts += [(self.hw(y), y) for y in (lerp(y0 + d0, y1 - d1, i / 60) for i in range(1, 60))]
        pts += [(self.hw(y1 - d1) * x, y1 - d1 * y) for x, y in reversed(corner(c.square[1], 48))]
        self.plan, self.run = pts, [0.0]
        for a, b in zip(pts, pts[1:]):
            self.run.append(self.run[-1] + math.dist(a, b))
        self.s0, self.s1, self.total = self.run[48], self.run[-49], self.run[-1]
        self.limit = self.total
        arch = c.arch
        self.reach = (self.sy(c.axles[0] - arch) if c.axles[0] - arch > y0 + d0 else self.s0,
                      self.sy(c.axles[-1] + arch) if c.axles[-1] + arch < y1 - d1 else self.s1)
        self.hold = (self.run[30], self.run[-31])
        self.over = tuple(self.outline(s)[1] for s in self.reach)

    def outline(self, s):
        if s < 0:
            x, y = self.outline(-s)
            return -x, y
        if s > self.total:
            x, y = self.outline(2 * self.total - s)
            return -x, y
        i = min(bisect_right(self.run, s) - 1, len(self.run) - 2)
        t = (s - self.run[i]) / (self.run[i + 1] - self.run[i])
        return tuple(lerp(a, b, t) for a, b in zip(self.plan[i], self.plan[i + 1]))

    def sy(self, y):
        """s of the side point at length y."""
        for i in range(48, len(self.plan) - 48):
            if self.plan[i][1] >= y:
                a, b = self.plan[i - 1][1], self.plan[i][1]
                return lerp(self.run[i - 1], self.run[i], (y - a) / (b - a))
        return self.s1

    def ends(self, s):
        s = abs(s)
        return (1 - smooth((s - self.hold[0]) / (self.reach[0] - self.hold[0])),
                smooth((s - self.reach[1]) / (self.hold[1] - self.reach[1])))

    def row(self, s, r):
        """Point on section row r (may be fractional)."""
        c = self.c
        x, y = self.outline(s)
        wr, wf = self.ends(s)
        i = min(int(r), len(c.side) - 2)
        mix = lambda sec: [lerp(a, b, r - i) for a, b in zip(sec[i], sec[i + 1])]
        (dr, zr), (ds, v), (df, zf) = mix(c.rear), mix(c.side), mix(c.front)
        z = lerp(c.sill, self.belt(y), v) * (1 - wr - wf) + zr * wr + zf * wf
        x *= 1 - ds / self.hw(y)
        if c.flare and wr + wf < 1:
            for axle in c.axles:
                gap = math.hypot(y - axle, z - c.hub) - c.arch
                x += math.copysign(c.flare, x) * smooth(1 - gap / 0.16) * (1 - wr - wf) * smooth((self.belt(y) - z) / 0.2)
        # Insets squeeze the whole overhang, so corner columns keep their order.
        yr, yf = self.over
        if y < yr:
            y += dr * (yr - y) / (yr - c.y[0])
        elif y > yf:
            y -= df * (y - yf) / (c.y[1] - yf)
        return x, y, z

    def at(self, s, z):
        n = len(self.c.side) - 1
        lo, hi = 0.0, float(n)
        for _ in range(16):
            mid = (lo + hi) / 2
            if self.row(s, mid)[2] < z:
                lo = mid
            else:
                hi = mid
        return self.row(s, (lo + hi) / 2)

    def lid(self, x, y):
        """Height of hood and deck."""
        e = self.belt(y)
        return e + (self.crown(y) - e) * (1 - min(1, abs(x) / (self.hw(y) - 0.06)) ** self.c.crowning)

    def columns(self):
        c, far = self.c, self.far
        n = c.ends if not far else c.far_ends

        def pick(i0, i1):
            """Columns spread by length and by how fast the outline turns."""
            w = [0.0]
            for i in range(i0, i1):
                a, b = self.plan[max(i - 1, 0)], self.plan[i]
                d = self.plan[min(i + 1, len(self.plan) - 1)]
                turn = abs(math.atan2(d[1] - b[1], d[0] - b[0]) - math.atan2(b[1] - a[1], b[0] - a[0])) if i else 0
                w.append(w[-1] + (self.run[i + 1] - self.run[i]) + turn * 0.7)
            out, k = [], 0
            for j in range(n + 1):
                t = w[-1] * j / n
                while k < len(w) - 2 and w[k + 1] < t:
                    k += 1
                f = (t - w[k]) / (w[k + 1] - w[k])
                out.append(lerp(self.run[i0 + k], self.run[i0 + k + 1], min(f, 1)))
            return out
        cols = [(s, None) for s in pick(0, 48)]
        y = c.y[0] + c.depth[0]
        steps = 4 if far else 11
        stops = []
        for axle in c.axles:
            stops.append((axle - c.arch, None))
            stops += [(axle - c.arch * math.cos(math.pi * i / steps), c.hub + c.arch * math.sin(math.pi * i / steps)) for i in range(steps + 1)]
            stops.append((axle + c.arch, None))
        stops.append((c.y[1] - c.depth[1], None))
        for b in c.breaks:
            stops.insert(next(i for i, stop in enumerate(stops) if stop[0] > b), (b, None))
        for stop, clamp in stops:
            gap = stop - y
            if clamp is None:
                k = max(1, round(gap / (0.9 if far else 0.27)))
                cols += [(self.sy(y + gap * i / k), None) for i in range(1, k + 1)]
            elif clamp is not None:
                cols.append((self.sy(stop), clamp))
            y = max(y, stop)
        cols.pop()
        return cols + [(s, None) for s in pick(len(self.plan) - 49, len(self.plan) - 1)], n

    def build(self, hole):
        """Skin, wheel wells, undertray and lid. `hole(x, y)` is true where the lid is hidden or open."""
        c, out = self.c, self.out
        cols, n = self.columns()
        rows = self.rows
        grid = []
        for r in range(len(rows)):
            line = []
            for s, clamp in cols:
                p = self.row(s, r)
                line.append(self.at(s, clamp) if clamp and p[2] < clamp else p)
            grid.append(line)

        def skin(i, j):
            wr, wf = self.ends(cols[i][0])
            zone = "rear" if wr > 0.5 else "front" if wf > 0.5 else "side"
            for top, name in c.skin.get(zone, ()):
                if rows[j + 1] <= top:
                    return name
            return "paint"
        out.grid(grid, skin)
        self.ring_top, self.n = grid[-1], n
        lid = coons(grid[-1], n, self.lid)
        out.grid(lid, c.skin.get("lid", "paint"), keep=lambda i, j: not all(hole(*lid[b][a][:2]) for a in (i, i + 1) for b in (j, j + 1)))
        xi = c.inner
        y0, y1 = c.axles[0] - c.arch, c.axles[-1] + c.arch
        out.grid([[(min(p[0], xi), min(max(p[1], y0), y1), p[2]) for p in grid[0]], grid[0]], "trim")
        z0, z1 = c.sill + 0.02, c.hub + c.arch - 0.004
        out.grid([[(0, y0, z0), (xi, y0, z0), (xi, y1, z0), (0, y1, z0)], [(0, y0, z1), (xi, y0, z1), (xi, y1, z1), (0, y1, z1)]], "trim")
        out.grid([[(xi, y0, z0), (xi, y1, z0)], [(0, y0, z0), (0, y1, z0)]], "trim")

    def cladding(self, width, off, mat, z_sill):
        """Moulded band around each arch, straight below the hub like the opening itself."""
        c, n = self.c, 4 if self.far else 11
        band = [(-0.004, -0.03), (0.0, off * 0.4), (0.01, off), (width - 0.012, off), (width, off * 0.4), (width, -0.01)]
        for axle in c.axles:
            rows = []
            for dr, o in band if not self.far else [(0, off), (width, off)]:
                q = c.arch + dr
                pts = [(axle - q, z_sill), *((axle - q * math.cos(math.pi * i / n), c.hub + q * math.sin(math.pi * i / n)) for i in range(n + 1)), (axle + q, z_sill)]
                rows.append([self.lift(self.sy(y), z, o) for y, z in pts])
            self.out.grid(rows, mat)


class Cabin(Surface):
    """Greenhouse. Patch coordinates are (column, t): t is 0 at the belt and 1 at the roof edge."""
    eps = 0.02
    seg = 0.7

    def __init__(self, shell, spec, out, far):
        c = self.c = SimpleNamespace(**{"bulge": 0.025, "drop": 0.05, "back_glass": 0.86, "wind_glass": 0.93, "glass_t": (0.07, 0.9),
                                        "rail": 0.06, "roof_mat": "paint", "frame": "paint", "sink": 0.02, "ends": 5, **spec})
        self.shell, self.out, self.far = shell, out, far
        self.roof = curve(c.roof)
        self.xb, self.xt = curve(c.half_base), curve(c.half_top)
        n = self.n = c.ends if not far else 3
        cols, tags = [], []

        def end(edge, glass, order, tag):
            fs = [glass * i / (n - 1) for i in range(n)] + [1.0]
            for f in fs if order else fs[::-1]:
                yb, yt = lerp(edge[0], edge[1], f * f), lerp(edge[2], edge[3], f * f)
                cols.append((self.xb(edge[1]) * f, yb, self.xt(edge[3]) * f, yt))
            tags.extend([tag] * (n - 1) + ["pillar"] if order else ["pillar"] + [tag] * (n - 1))
        end(c.back, c.back_glass, True, "back")
        yb, yt = c.back[1], c.back[3]
        for b, t, tag, k in c.lines:
            k = k if not far else 1
            for i in range(1, k + 1):
                y0, y1 = lerp(yb, b, i / k), lerp(yt, t, i / k)
                cols.append((self.xb(y0), y0, self.xt(y1), y1))
                tags.append(tag)
            yb, yt = b, t
        cols.pop()
        end(c.front, c.wind_glass, False, "wind")
        self.cols, self.tags = cols, tags

    def height(self, x, y):
        return self.roof(y) - self.c.drop * (abs(x) / self.xt(y)) ** 2.4

    def column(self, k):
        if k < 0:
            x, y, u, v = self.column(-k)
            return -x, y, -u, v
        i = min(int(k), len(self.cols) - 2)
        return tuple(lerp(a, b, k - i) for a, b in zip(self.cols[i], self.cols[i + 1]))

    def out_dir(self, k):
        a, b = self.column(k - 0.5), self.column(min(k + 0.5, len(self.cols) - 1))
        if k > len(self.cols) - 1.5:
            return Vector((0, 1)) if k > len(self.cols) - 1.01 else Vector((b[1] - a[1], a[0] - b[0])).normalized()
        return Vector((b[1] - a[1], a[0] - b[0])).normalized()

    def at(self, k, t):
        x, y, u, v = self.column(k)
        n = self.out_dir(k) * self.c.bulge * 4 * t * (1 - t)
        z0 = self.shell.lid(x, y) - self.c.sink
        return lerp(x, u, t) + n.x, lerp(y, v, t) + n.y, lerp(z0, self.height(u, v) - 0.022, t)

    def inside(self, x, y, margin=0.06):
        """Is (x, y) under the greenhouse?"""
        if not self.c.back[0] + margin < y < self.c.front[0] - margin:
            return False
        f = abs(x) / self.xb(y)
        return f < 1 - margin and lerp(self.c.back[0], self.c.back[1], f * f) + margin < y < lerp(self.c.front[0], self.c.front[1], f * f) - margin

    def build(self):
        c, out = self.c, self.out
        lo, hi = c.glass_t
        ts = [0, lo, lerp(lo, hi, 0.35), lerp(lo, hi, 0.7), hi, 1] if not self.far else [0, hi, 1]
        n = len(self.cols)
        rows = [[self.at(k, t) for k in range(n)] for t in ts]

        def skin(i, j):
            tag = self.tags[i]
            glazed = tag in ("glass", "back", "wind")
            if j == len(ts) - 2 or tag in ("paint", "pillar"):
                return c.frame
            if j == 0 and not self.far:
                return "trim"
            return "glass" if glazed else tag
        out.grid(rows, skin)
        ring = rows[-1]
        if not self.far:
            inner = []
            for k in range(n):
                x, y, z = ring[k]
                d = self.out_dir(k) * c.rail
                x, y = max(0, x - d.x), y - d.y
                if k in (0, n - 1):
                    x = 0
                inner.append((x, y, self.height(x, y)))
            out.grid([ring, inner], c.frame)
            ring = inner
        if c.roof_mat:
            out.grid(coons(ring, self.n, self.height, 6), c.roof_mat)


def lathe(out, at, prof, n, mat):
    """Revolve (dx, radius) around a wheel axle. `mat` may depend on the band."""
    x, y, z = at
    turn = [2 * math.pi * k / n - math.pi / 2 for k in range(n + 1)]  # first vertex on the road
    rows = [[(x + dx, y + r * math.cos(q), z + r * math.sin(q)) for q in turn] for dx, r in prof]
    out.grid(rows, mat if isinstance(mat, str) else lambda i, j: mat(j))


def wheel(out, x, y, r, width, rim, far, spokes=10, style="rim", wide=0.42, fork=0.0):
    """Right-hand wheel whose outer face sits at x. Behind the spokes are a dark barrel, a vented disc and a caliper.

    `wide` is how much of its share of the circle a spoke fills, and `fork` how far each one splits in two.
    """
    w = width
    if far:
        lathe(out, (x, y, r), [(-w, r), (0, r), (0, rim), (-0.05, rim * 0.86), (-0.03, 0.0)], 10, lambda j: "rubber" if j < 2 else "rim" if j == 2 else style)
        return
    n = 26
    lathe(out, (x, y, r), [(-w, rim), (-w, r - 0.045), (-w + 0.04, r), (-0.045, r), (-0.018, r - 0.012), (0.004, r - 0.048), (0.002, rim + 0.030), (-0.006, rim + 0.012)], n, "rubber")
    lathe(out, (x, y, r), [(-0.006, rim + 0.012), (0.001, rim + 0.006), (-0.002, rim - 0.004), (-0.020, rim - 0.012)], n, "rim")
    lathe(out, (x, y, r), [(-0.020, rim - 0.012), (-0.150, rim - 0.026)], n, "steel_dark")
    lathe(out, (x, y, r), [(-0.150, rim - 0.026), (-0.150, 0.0)], 12, "trim")
    disc = rim * 0.76
    lathe(out, (x, y, r), [(-0.125, disc), (-0.098, disc), (-0.096, disc - 0.010), (-0.096, disc * 0.52), (-0.078, disc * 0.50), (-0.078, 0.0)], 20,
          lambda j: "steel_dark" if j == 0 or j > 2 else "steel")
    grip = [math.radians(a) for a in (28, 44, 60, 76)]
    at = lambda dx, q, a: (x + dx, y - q * math.cos(a), r + q * math.sin(a))
    out.grid([[at(dx, q, a) for a in grip] for dx, q in ((-0.125, disc + 0.012), (-0.074, disc + 0.012), (-0.068, disc - 0.004), (-0.068, disc * 0.60), (-0.096, disc * 0.56))], "caliper")
    for k in range(spokes):
        for lean in ((-fork, fork) if fork else (0,)):
            a = 2 * math.pi * k / spokes
            d, t = Vector((0, math.cos(a), math.sin(a))), Vector((0, -math.sin(a), math.cos(a)))
            c = Vector((x, y, r))
            half = math.pi * rim / spokes * wide * (0.55 if fork else 1)
            rows = []
            for side, lift in ((1, -0.034), (0.72, 0), (-0.72, 0), (-1, -0.034)):
                rows.append([c + d * q + t * (side * h + lean * q) + Vector((dx + lift, 0, 0))
                             for q, h, dx in ((0.034, half * 0.62, -0.046), (rim * 0.5, half * 0.72, -0.036), (rim - 0.008, half, -0.012))])
            out.grid(rows, style)
    lathe(out, (x, y, r), [(-0.060, 0.060), (-0.040, 0.054), (-0.036, 0.034), (-0.041, 0.030), (-0.040, 0.0)], 14, lambda j: style if j < 2 else "trim")


def blob(out, at, size, mat, power=2.6, n=10, m=5):
    """Rounded pod (superellipsoid) for mirror housings and tanks."""
    p = lambda v: math.copysign(abs(v) ** (2 / power), v)
    rows = []
    for j in range(m + 1):
        b = lerp(-math.pi / 2, math.pi / 2, j / m)
        rows.append([(at[0] + size[0] / 2 * p(math.cos(b)) * p(math.cos(a)), at[1] + size[1] / 2 * p(math.cos(b)) * p(math.sin(a)),
                      at[2] + size[2] / 2 * p(math.sin(b))) for a in (2 * math.pi * i / n for i in range(n + 1))])
    out.grid(rows, mat)


def brick(out, lo, hi, mat):
    """Plain box from corner to corner, for small parts and underpinnings."""
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    # A box on the centre line needs no face there.
    ring = lambda z: [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z), (x0, y0, z)][:5 if x0 else 4]
    out.grid([ring(z0), ring(z1)], mat)
    out.grid([[(x0, y0, z1), (x1, y0, z1)], [(x0, y1, z1), (x1, y1, z1)]], mat)
    out.grid([[(x0, y1, z0), (x1, y1, z0)], [(x0, y0, z0), (x1, y0, z0)]], mat)


def pipe(shell, x, z, r, mat="chrome", length=0.12, flat=1.0, n=14):
    """Exhaust tip pointing rearwards, just proud of the bumper, dark inside."""
    out, y = shell.out, shell.at(x, z)[1] - 0.025
    ring = lambda q, dy: [(x + q * math.cos(2 * math.pi * k / n) / flat, y + dy, z + q * math.sin(2 * math.pi * k / n) * flat) for k in range(n + 1)]
    out.grid([ring(r, length), ring(r, 0.004), ring(r - 0.004, 0), ring(r - 0.01, 0.004), ring(r - 0.012, 0.06)], lambda i, j: mat)
    out.grid([ring(r - 0.012, 0.06), ring(0, 0.06)], "trim")


def mirror(out, x, y, z, size=(0.2, 0.12, 0.14), mat="paint", far=False):
    """Door mirror: pod, stalk and a rear-facing glass."""
    w, d, h = (v / 2 for v in size)
    if far:
        brick(out, (x - w - 0.09, y - d, z - h), (x + w, y + d, z + h), mat)
    else:
        blob(out, (x, y, z), size, mat, 2.8)
    if not far:
        yb = y - d - 0.002
        out.grid([[(x - w * 0.72, yb, z - h * 0.66), (x + w * 0.72, yb, z - h * 0.66)], [(x - w * 0.72, yb, z + h * 0.66), (x + w * 0.72, yb, z + h * 0.66)]], "glass")
        brick(out, (x - w - 0.1, y - 0.03, z - h * 0.95), (x - w * 0.3, y + 0.03, z - h * 0.55), "trim")


GLYPHS = {"8": "lrtb-", "0": "lrtb", "H": "lr-", "A": "lrt-", "U": "lrb", "E": "tb-"}


def plate(shell, z, text, off=0.006, frame=True):
    """Licence plate. The half-text is mirrored with the car, so it only uses symmetric characters."""
    if frame and not shell.far:
        shell.patch([(0, z - 0.092), (0.17, z - 0.092)], [(0, z + 0.092), (0.17, z + 0.092)], off, "trim")
    shell.patch([(0, z - 0.076), (0.153, z - 0.076)], [(0, z + 0.076), (0.153, z + 0.076)], off + 0.006, "plate", edge=0.004)
    if shell.far:
        return
    for i, char in enumerate(text):
        x, w, h = 0.022 + i * 0.043, 0.026, 0.032
        for b in GLYPHS[char]:
            a, c = {"l": ((0, -h), (0, h)), "r": ((w, -h), (w, h)), "-": ((0, 0), (w, 0)), "t": ((0, h), (w, h)), "b": ((0, -h), (w, -h))}[b]
            shell.ribbon([(x + a[0], z - 0.006 + a[1]), (x + c[0], z - 0.006 + c[1])], 0.007, off + 0.0085, "trim", flat=True)


def lamps(shell, points):
    """Emitters on the shell, on both sides unless on the centre line. points: (kind, s, z, size)."""
    out = []
    for kind, s, z, size in points:
        p, facing = shell.lift(s, z, 0.02), FRONT if kind == "head" else REAR
        if kind == "turn":
            out += [nl.emit("turn_r", p, size, facing), nl.emit("turn_l", (-p.x, p.y, p.z), size, facing)]
        else:
            out.append(nl.emit(kind, p, size, facing))
            if s:
                out.append(nl.emit(kind, (-p.x, p.y, p.z), size, facing))
    return out


def car(name, shell_spec, cabin_spec, wheels, dress, open_bed=None):
    """Assemble one car at both levels of detail. `dress(shell, cabin, out, far)` adds everything that makes it that car."""
    lods, marks = [], []
    for far in (False, True):
        out = Mesh()
        shell = Shell(shell_spec, out, far)
        cabin = Cabin(shell, cabin_spec, out, far)
        shell.build(lambda x, y: cabin.inside(x, y) or bool(open_bed and open_bed(x, y)))
        cabin.build()
        r, w, rim, spokes, inset, look = wheels
        for axle in shell_spec["axles"]:
            wheel(out, shell.hw(axle) - inset, axle, r, w, rim, far, spokes, **look)
        extra = dress(shell, cabin, out, far)
        lods.append(nl.join([out.obj()], f"{name}_LOD{int(far)}", 50))
        if not far:
            marks = extra
    return nl.asset(name, *lods, marks)


def bar(out, xs, prof, mat):
    """Extrude a (y, z) profile across the car. It climbs the rear face, runs forward on top and closes below.

    An entry of `xs` may be (x, dy) to sweep that station forward.
    """
    xs = [x if isinstance(x, tuple) else (x, 0) for x in xs]
    prof = [*prof, prof[0]]
    out.grid([[(x, y + dy, z) for x, dy in xs] for y, z in prof], mat)
    out.poly([(xs[-1][0], y + xs[-1][1], z) for y, z in reversed(prof[:-1])], mat)


def fin(shell, x, z0, z1):
    """Diffuser strake."""
    y = shell.at(x, z1)[1]
    brick(shell.out, (x, y - 0.012, z0), (x + 0.014, y + 0.25, z1), "trim")


def hull(out, prof, y0, y1, mat, rear=True, front=True):
    """Extrude a half (x, z) profile, from bottom centre round the side to top centre, along the vehicle."""
    out.grid([[(x, y1, z) for x, z in prof], [(x, y0, z) for x, z in prof]], mat)
    if rear:
        out.poly([(x, y0, z) for x, z in prof], mat)
    if front:
        out.poly([(x, y1, z) for x, z in reversed(prof)], mat)


class Wall(Surface):
    """Flat panel: the rear face at length y, or the right side at x."""
    seg = 9

    def __init__(self, out, far, y=None, x=None):
        self.out, self.far, self.y, self.x = out, far, y, x

    def at(self, a, b):
        return (a, self.y, b) if self.x is None else (self.x, a, b)


def door_lines(shell, ys, z0, z1):
    """Vertical shut lines at the given lengths, from sill to belt."""
    for y in ys:
        shell.line([(shell.sy(y), z0), (shell.sy(y + 0.01), lerp(z0, z1, 0.6)), (shell.sy(y - 0.02), z1)])


def handle(shell, y, z, mat="paint", length=0.2):
    if not shell.far:
        a, b = shell.sy(y - length / 2), shell.sy(y + length / 2)
        shell.patch([(a, z - 0.014), (b, z - 0.017)], [(a, z + 0.014), (b, z + 0.017)], 0.028, mat)


# --- sedan: three-box saloon, C-shaped lamps ------------------------------------------------------------

def sedan():
    body = dict(
        y=(-2.45, 2.45), width=[(-2.1, 0.88), (-1.35, 0.925), (0, 0.93), (1.5, 0.92), (1.9, 0.885)], depth=(0.5, 0.56), square=(3.0, 2.3),
        belt=[(-2.45, 1.035), (-1.6, 1.035), (-0.5, 0.99), (0.9, 0.945), (1.7, 0.87), (2.2, 0.77), (2.45, 0.70)],
        crown=[(-2.45, 1.075), (-1.6, 1.07), (0.9, 1.01), (1.3, 0.995), (1.9, 0.915), (2.25, 0.82), (2.45, 0.735)], crowning=2.5,
        rear=[(0.20, 0.25), (0.07, 0.30), (0.02, 0.40), (0.0, 0.52), (0.005, 0.62), (0.055, 0.665), (0.052, 0.80), (0.049, 0.93), (0.012, 1.035), (0.03, 1.06)],
        side=[(0.055, 0), (0.010, 0.05), (0.014, 0.14), (0.045, 0.30), (0.028, 0.50), (0.0, 0.71), (0.005, 0.755), (0.030, 0.82), (0.045, 0.94), (0.075, 1)],
        front=[(0.16, 0.2), (0.03, 0.25), (0, 0.36), (0, 0.48), (0.015, 0.56), (0.035, 0.61), (0.06, 0.645), (0.10, 0.675), (0.17, 0.705), (0.26, 0.735)],
        axles=(-1.35, 1.5), hub=0.34, arch=0.385, flare=0.012, inner=0.62, skin={"rear": [(2, "paint_dark")], "front": [(1, "paint_dark")], "side": [(1, "paint_dark")]})
    cab = dict(
        back=(-1.86, -1.62, -1.12, -1.0), front=(1.24, 0.98, 0.42, 0.3),
        lines=[(-1.3, -0.9, "paint", 2), (-0.30, -0.32, "glass", 3), (-0.18, -0.22, "paint_dark", 1), (0.84, 0.22, "glass", 3), (0.98, 0.3, "paint", 1)],
        half_base=[(-1.62, 0.72), (-1.1, 0.79), (0, 0.815), (0.98, 0.76)], half_top=[(-1.0, 0.53), (-0.3, 0.57), (0.3, 0.55)], bulge=0.035,
        roof=[(-1.12, 1.385), (-0.45, 1.445), (0.0, 1.45), (0.28, 1.43), (0.42, 1.402)])

    def dress(s, k, out, far):
        # Lamp housing, then a C of running light around the brake element.
        s.patch([(0.42, 0.835), (0.80, 0.80), (1.22, 0.835)], [(0.40, 0.955), (0.80, 0.965), (1.30, 0.955)], 0.006, "glass")
        s.ribbon([(1.20, 0.935), (0.92, 0.943), (0.52, 0.938), (0.475, 0.91), (0.485, 0.868), (0.54, 0.846), (0.80, 0.826), (1.12, 0.842)], 0.02, 0.019, "lamp_tail")
        s.patch([(0.58, 0.873), (0.84, 0.858)], [(0.57, 0.912), (0.84, 0.914)], 0.018, "lamp_brake")
        s.patch([(0.88, 0.857), (1.08, 0.867)], [(0.88, 0.914), (1.10, 0.912)], 0.018, "lamp_turn_r")
        s.patch([(0, 0.925), (0.39, 0.925)], [(0, 0.942), (0.39, 0.942)], 0.01, "chrome", edge=0.004)
        plate(s, 0.805, "0H8")
        s.line([(0, 0.675), (0.66, 0.675), (0.70, 0.70), (0.715, 0.80)])
        s.line([(1.05, 0.66), (1.36, 0.655), (s.sy(-1.76), 0.65)])
        if not far:
            s.ring(0, 0.985, 0, 0.032, 0.012, "chrome", 14)
        s.patch([(0.60, 0.42), (0.86, 0.42)], [(0.60, 0.445), (0.88, 0.45)], 0.008, "trim")
        if not far:
            pipe(s, 0.56, 0.325, 0.044, flat=0.75)
            k.patch([(0, 0.93), (0.9, 0.93)], [(0, 0.965), (0.9, 0.965)], 0.006, "lamp_brake", edge=0.004)
        front(s, grille=(0.36, 0.60, 0.42), lamp=[(0.50, 0.60), (0.80, 0.605), (1.20, 0.665)], high=[(0.48, 0.655), (0.80, 0.68), (1.28, 0.735)], intake=(0.27, 0.36, 0.55),
              sign=dict(bands=[(0.04, 0.96, 0.72, 0.92)], eyes=[(0.20, 0.36, 0.020), (0.42, 0.38, 0.020)]))
        door_lines(s, (-0.24, 0.92), 0.3, 0.95)
        s.line([(s.sy(-0.93), 0.62), (s.sy(-1.02), 0.80), (s.sy(-1.2), 0.98)])
        for y in (-0.93, 0.02):
            handle(s, y, 0.86)
        mirror(out, 0.99, 0.80, 1.03, far=far)
        return lamps(s, [("head", s.total - 0.82, 0.645, 0.34), ("tail", 0.80, 0.885, 0.42), ("turn", 0.98, 0.888, 0.2)])
    return car("sedan", body, cab, (0.34, 0.22, 0.245, 5, 0.008, dict(wide=0.40, fork=0.17)), dress)


def front(s, grille, lamp, high, intake, bars=3, light=(0.28, 0.74), sign=None):
    """Front face shared by the cars: grille, lower intake and wrap-around head lamps, measured from the centre.

    `sign` is what the lamps look like lit. Bands are (from, to) shares of the lamp's length and height.
    """
    e = s.total
    if grille:
        z0, z1, w = grille
        s.patch([(e - w * 0.84, z0), (e, z0)], [(e - w, z1), (e, z1)], 0.012, "trim")
        for i in range(bars if not s.far else 0):
            f = (i + 1) / (bars + 1)
            z, q = lerp(z0, z1, f), lerp(w * 0.84, w, f) - 0.02
            s.patch([(e - q, z - 0.006), (e, z - 0.006)], [(e - q, z + 0.006), (e, z + 0.006)], 0.018, "steel_dark", flat=True)
    z0, z1, w = intake
    s.patch([(e - w, z0), (e, z0)], [(e - w * 1.08, z1), (e, z1)], 0.012, "trim")
    lo, hi = [(e - a, z) for a, z in lamp][::-1], [(e - a, z) for a, z in high][::-1]
    s.patch(lo, hi, 0.008, "glass")
    inner = lambda f: [(lerp(a[0], b[0], f), lerp(a[1], b[1], f)) for a, b in zip(lo, hi)]
    # Points of the lamp at a share of its length, from the grille outwards.
    low, top = curve([(p[0], p[1]) for p in lo]), curve([(p[0], p[1]) for p in hi])
    inside, outside = max(lo[-1][0], hi[-1][0]), min(lo[0][0], hi[0][0])

    def spot(u, v):
        q = lerp(inside, outside, u)
        return q, lerp(low(q), top(q), v)
    if s.far or not sign:
        return s.patch(inner(light[0]), inner(light[1]), 0.015, "lamp_head", edge=0.005)
    for u0, u1, v0, v1 in sign.get("bands", ()):
        us = [lerp(u1, u0, i / 4) for i in range(5)]
        s.patch([spot(u, v0) for u in us], [spot(u, v1) for u in us], 0.015, "lamp_head", edge=0.004)
    for u, v, r in sign.get("eyes", ()):
        q, z = spot(u, v)
        s.ring(q, z, r, r + 0.011, 0.024, "chrome", 16)
        s.ring(q, z, 0, r, 0.016, "lamp_head", 16)
    for z0, z1, w in sign.get("across", ()):
        s.patch([(e - w, z0), (e, z0)], [(e - w, z1), (e, z1)], 0.012, "lamp_head", edge=0.004)


# --- ev: cab-forward electric fastback, one light bar across the tail -----------------------------------

def ev():
    body = dict(
        y=(-2.38, 2.38), width=[(-1.85, 0.915), (-1.4, 0.945), (0, 0.94), (1.46, 0.935), (1.88, 0.90)], depth=(0.5, 0.5), square=(2.7, 2.2),
        belt=[(-2.38, 1.045), (-1.6, 1.05), (-0.5, 1.0), (0.9, 0.955), (1.6, 0.88), (2.1, 0.76), (2.38, 0.66)],
        crown=[(-2.38, 1.10), (-1.9, 1.095), (0.9, 1.03), (1.4, 0.995), (1.9, 0.87), (2.38, 0.685)], crowning=2.2,
        rear=[(0.20, 0.24), (0.08, 0.29), (0.03, 0.38), (0.0, 0.48), (0.006, 0.63), (0.045, 0.70), (0.075, 0.84), (0.08, 0.96), (0.02, 1.06), (0.0, 1.085)],
        side=[(0.05, 0), (0.008, 0.05), (0.016, 0.15), (0.042, 0.30), (0.024, 0.50), (0.0, 0.70), (0.003, 0.78), (0.016, 0.86), (0.036, 0.95), (0.062, 1)],
        front=[(0.14, 0.2), (0.03, 0.25), (0, 0.34), (0, 0.44), (0.012, 0.51), (0.032, 0.56), (0.06, 0.60), (0.10, 0.63), (0.15, 0.655), (0.22, 0.68)],
        axles=(-1.44, 1.46), hub=0.35, arch=0.395, flare=0.014, inner=0.62,
        skin={"rear": [(2, "paint_dark")], "front": [(1, "paint_dark")], "side": [(1, "paint_dark")]})
    cab = dict(
        back=(-2.06, -1.74, -0.78, -0.66), front=(1.66, 1.34, 0.58, 0.42),
        lines=[(-1.30, -0.62, "paint", 2), (-0.32, -0.30, "glass", 3), (-0.20, -0.20, "paint_dark", 1), (1.16, 0.34, "glass", 4), (1.34, 0.42, "paint", 1)],
        half_base=[(-1.74, 0.64), (-1.2, 0.77), (0, 0.82), (1.34, 0.75)], half_top=[(-0.66, 0.51), (0, 0.555), (0.42, 0.54)],
        roof=[(-0.78, 1.395), (-0.15, 1.445), (0.15, 1.445), (0.42, 1.42), (0.58, 1.39)], roof_mat="glass", bulge=0.04)

    def dress(s, k, out, far):
        s.patch([(0, 0.872), (0.8, 0.872), (1.24, 0.895)], [(0, 0.975), (0.8, 0.975), (1.28, 0.968)], 0.006, "glass")
        s.ribbon([(0, 0.95), (0.6, 0.95), (0.9, 0.95), (1.26, 0.95)], 0.026, 0.02, "lamp_tail", taper=(1, 0.6))
        s.patch([(0.52, 0.886), (0.88, 0.886)], [(0.50, 0.918), (0.88, 0.918)], 0.018, "lamp_brake")
        s.patch([(0.91, 0.887), (1.12, 0.897)], [(0.91, 0.918), (1.14, 0.922)], 0.018, "lamp_turn_r")
        plate(s, 0.56, "UA0")
        s.line([(0, 0.70), (0.62, 0.70), (0.72, 0.74), (0.76, 0.87)])
        s.line([(1.0, 0.68), (s.sy(-1.84), 0.70)])
        if not far:
            for x in (0.18, 0.42):
                fin(s, x, 0.25, 0.37)
            k.patch([(0, 0.915), (0.8, 0.915)], [(0, 0.945), (0.8, 0.945)], 0.006, "lamp_brake", edge=0.004)
        front(s, None, [(0.52, 0.575), (0.80, 0.59), (1.10, 0.65)], [(0.50, 0.605), (0.80, 0.65), (1.16, 0.725)], (0.27, 0.37, 0.56), light=(0.45, 0.85),
              sign=dict(bands=[(0.0, 1.0, 0.55, 0.82)], across=[(0.592, 0.603, 0.53)]))
        door_lines(s, (-0.24, 1.0), 0.3, 0.96)
        s.line([(s.sy(-1.0), 0.62), (s.sy(-1.08), 0.80), (s.sy(-1.26), 0.99)])
        for y in (-0.98, 0.0):
            handle(s, y, 0.85)
        mirror(out, 1.0, 0.98, 1.03, (0.19, 0.12, 0.12), far=far)
        return lamps(s, [("head", s.total - 0.80, 0.625, 0.3), ("tail", 0, 0.95, 0.7), ("tail", 0.80, 0.95, 0.7), ("turn", 1.0, 0.905, 0.2)])
    return car("ev", body, cab, (0.35, 0.23, 0.270, 5, 0.006, dict(wide=0.80)), dress)


# --- coupe: low, long-hooded, wide-hipped, twin round lamps ---------------------------------------------

def coupe():
    body = dict(
        y=(-2.25, 2.25), width=[(-1.75, 0.925), (-1.32, 0.955), (-0.2, 0.90), (1.3, 0.93), (1.7, 0.895)], depth=(0.5, 0.55), square=(2.9, 2.2),
        belt=[(-2.25, 0.955), (-1.5, 0.985), (-1.0, 0.965), (-0.3, 0.905), (0.6, 0.875), (1.3, 0.865), (1.8, 0.76), (2.25, 0.61)],
        crown=[(-2.25, 1.03), (-2.05, 1.005), (-1.6, 1.0), (0.4, 0.95), (0.9, 0.935), (1.6, 0.845), (2.25, 0.635)], crowning=2.4, sill=0.17,
        rear=[(0.24, 0.20), (0.10, 0.25), (0.06, 0.38), (0.0, 0.47), (0.0, 0.62), (0.05, 0.665), (0.055, 0.72), (0.055, 0.89), (0.01, 0.965), (-0.012, 1.02)],
        side=[(0.05, 0), (0.0, 0.05), (0.008, 0.13), (0.055, 0.30), (0.035, 0.50), (0.004, 0.70), (0.0, 0.76), (0.022, 0.85), (0.045, 0.95), (0.08, 1)],
        front=[(0.12, 0.14), (0.0, 0.18), (0.02, 0.28), (0.01, 0.40), (0.02, 0.47), (0.045, 0.515), (0.08, 0.55), (0.12, 0.575), (0.17, 0.60), (0.24, 0.625)],
        axles=(-1.32, 1.30), hub=0.345, arch=0.385, flare=0.022, inner=0.60,
        skin={"rear": [(2, "paint_dark")], "front": [(1, "paint_dark")], "side": [(1, "paint_dark")]})
    cab = dict(
        back=(-1.70, -1.40, -0.62, -0.50), front=(0.92, 0.60, 0.06, -0.04),
        lines=[(-0.92, -0.42, "paint", 2), (0.44, -0.10, "glass", 4), (0.60, -0.04, "paint", 1)],
        half_base=[(-1.40, 0.60), (-0.9, 0.73), (0, 0.765), (0.60, 0.72)], half_top=[(-0.50, 0.49), (-0.25, 0.52), (-0.04, 0.51)],
        roof=[(-0.62, 1.215), (-0.3, 1.262), (-0.1, 1.27), (0.06, 1.25)], drop=0.045, rail=0.05, bulge=0.035)

    def dress(s, k, out, far):
        s.patch([(0, 0.695), (0.80, 0.695), (1.04, 0.73)], [(0, 0.885), (0.80, 0.885), (1.06, 0.87)], 0.006, "paint_dark")
        for x, r, core in ((0.80, 0.082, "lamp_brake"), (0.56, 0.072, "lamp_turn_r")):
            s.ring(x, 0.79, r - 0.024, r, 0.034, "lamp_tail", 20)
            s.ring(x, 0.79, 0, r - 0.03, 0.014, "glass", 14)
            s.ring(x, 0.79, 0, r - 0.045, 0.022, core, 14)
        plate(s, 0.79, "H0U", 0.010)
        s.line([(0, 0.668), (0.95, 0.668), (1.15, 0.70), (s.sy(-1.72), 0.70)])
        if not far:
            for x in (0.50, 0.615):
                pipe(s, x, 0.30, 0.045)
            for x in (0.10, 0.27):
                fin(s, x, 0.205, 0.36)
            k.patch([(0, 0.92), (0.8, 0.92)], [(0, 0.95), (0.8, 0.95)], 0.006, "lamp_brake", edge=0.004)
            s.patch([(0, 0.972), (0.70, 0.968), (0.98, 0.955)], [(0, 1.016), (0.70, 1.010), (1.02, 0.975)], 0.02, "paint_dark")
        front(s, (0.26, 0.42, 0.46), [(0.58, 0.52), (0.84, 0.545), (1.12, 0.61)], [(0.54, 0.565), (0.84, 0.625), (1.20, 0.70)], (0.17, 0.225, 0.72), light=(0.4, 0.85),
              sign=dict(bands=[(0.0, 0.90, 0.84, 0.99)], eyes=[(0.26, 0.42, 0.023), (0.54, 0.44, 0.025)]))
        door_lines(s, (-0.70, 0.62), 0.24, 0.88)
        handle(s, -0.55, 0.77)
        mirror(out, 0.95, 0.36, 0.98, (0.19, 0.11, 0.115), far=far)
        return lamps(s, [("head", s.total - 0.84, 0.59, 0.28), ("tail", 0.80, 0.79, 0.17), ("tail", 0.56, 0.79, 0.15), ("turn", 0.56, 0.79, 0.12)])
    return car("coupe", body, cab, (0.345, 0.26, 0.272, 7, 0.000, dict(style="steel_dark", wide=0.44, fork=0.10)), dress)


# --- suv: tall crossover, cladding, roof rails, slim blade lamps ----------------------------------------

def suv():
    body = dict(
        y=(-2.40, 2.40), width=[(-1.9, 0.915), (-1.4, 0.945), (0, 0.945), (1.42, 0.945), (1.85, 0.915)], depth=(0.42, 0.52), square=(3.2, 2.8), sill=0.29,
        belt=[(-2.40, 1.13), (-1.4, 1.12), (0, 1.085), (1.0, 1.07), (1.6, 1.03), (2.1, 0.95), (2.40, 0.86)],
        crown=[(-2.40, 1.15), (1.0, 1.125), (1.4, 1.115), (2.0, 1.04), (2.40, 0.90)], crowning=3,
        rear=[(0.16, 0.32), (0.05, 0.37), (0.0, 0.45), (0.0, 0.60), (0.02, 0.645), (0.065, 0.70), (0.062, 0.86), (0.058, 0.97), (0.035, 1.07), (0.065, 1.145)],
        side=[(0.05, 0), (0.0, 0.05), (0.004, 0.14), (0.038, 0.24), (0.036, 0.46), (0.006, 0.70), (0.0, 0.755), (0.024, 0.83), (0.034, 0.95), (0.065, 1)],
        front=[(0.14, 0.29), (0.03, 0.35), (0, 0.44), (0, 0.58), (0.01, 0.68), (0.02, 0.755), (0.04, 0.80), (0.07, 0.835), (0.12, 0.865), (0.19, 0.89)],
        axles=(-1.42, 1.42), hub=0.365, arch=0.425, flare=0.016, inner=0.64, far_rows=(0, 3, 6, 9),
        skin={"rear": [(3, "paint_dark")], "front": [(3, "paint_dark")], "side": [(3, "paint_dark")]})
    cab = dict(
        back=(-2.27, -2.08, -1.90, -1.74), front=(1.36, 1.08, 0.60, 0.46),
        lines=[(-1.86, -1.56, "paint", 1), (-1.26, -1.18, "glass", 2), (-1.16, -1.08, "paint_dark", 1), (-0.22, -0.24, "glass", 2), (-0.09, -0.13, "paint_dark", 1),
               (0.94, 0.36, "glass", 3), (1.08, 0.46, "paint", 1)],
        half_base=[(-2.08, 0.79), (-1.5, 0.83), (0, 0.84), (1.08, 0.79)], half_top=[(-1.74, 0.61), (-0.5, 0.645), (0.46, 0.61)],
        roof=[(-1.90, 1.625), (-0.8, 1.68), (0.0, 1.685), (0.60, 1.635)], drop=0.045, bulge=0.035, back_glass=0.84)

    def dress(s, k, out, far):
        if not far:
            s.cladding(0.055, 0.016, "paint_dark", 0.32)
        s.patch([(0, 0.985), (0.5, 0.985), (0.8, 0.945), (1.20, 0.965)], [(0, 1.03), (0.5, 1.035), (0.8, 1.045), (1.30, 1.055)], 0.007, "glass")
        s.ribbon([(0.34, 1.012), (0.62, 1.018), (0.86, 1.026), (1.27, 1.036)], 0.026, 0.021, "lamp_tail", taper=(0.55, 1))
        s.patch([(0.66, 0.968), (0.90, 0.955)], [(0.64, 0.994), (0.90, 0.998)], 0.019, "lamp_brake", edge=0.005)
        s.patch([(0.93, 0.956), (1.10, 0.962)], [(0.93, 0.999), (1.12, 1.008)], 0.019, "lamp_turn_r", edge=0.005)
        s.patch([(0.74, 0.50), (0.98, 0.50)], [(0.74, 0.525), (0.98, 0.525)], 0.01, "lamp_brake", edge=0.005)
        plate(s, 0.815, "8AH")
        s.line([(0, 0.675), (0.74, 0.675), (0.80, 0.72), (0.82, 0.94)])
        if not far:
            s.patch([(0, 0.36), (0.42, 0.36)], [(0, 0.425), (0.46, 0.425)], 0.016, "steel")
            pipe(s, 0.62, 0.415, 0.042, flat=0.8)
            k.ribbon([(0, 0.10), (2.6, 0.13)], 0.03, 0.012, "trim")
        # Roof spoiler with the third brake light in its trailing edge.
        bar(out, [0, 0.40, (0.53, 0.02), (0.575, 0.06)] if not far else [0, (0.56, 0.04)], [(-1.965, 1.572), (-1.975, 1.596), (-1.93, 1.612), (-1.76, 1.638), (-1.80, 1.56)], "paint")
        w = Wall(out, far, y=-1.97)
        w.patch([(0, 1.572), (0.17, 1.572)], [(0, 1.594), (0.17, 1.594)], 0.012, "lamp_brake", edge=0.004)
        rail = [(-1.62, 1.615), (-1.50, 1.68), (-0.6, 1.705), (0.12, 1.695), (0.28, 1.62)]
        for (y0, z0), (y1, z1) in zip(rail, rail[1:]) if not far else [(rail[1], rail[3])]:
            x = 0.565
            out.grid([[(x + dx, y0, z0 + dz) for dx, dz in ((0.018, -0.014), (0.018, 0.012), (-0.018, 0.012), (-0.018, -0.014), (0.018, -0.014))],
                      [(x + dx, y1, z1 + dz) for dx, dz in ((0.018, -0.014), (0.018, 0.012), (-0.018, 0.012), (-0.018, -0.014), (0.018, -0.014))]][::-1], "trim")
        front(s, (0.62, 0.80, 0.50), [(0.54, 0.77), (0.84, 0.77), (1.12, 0.80)], [(0.52, 0.815), (0.84, 0.845), (1.20, 0.90)], (0.40, 0.55, 0.52),
              sign=dict(bands=[(0.0, 1.0, 0.74, 0.97), (0.10, 0.42, 0.12, 0.50), (0.50, 0.82, 0.12, 0.50)]))
        door_lines(s, (-0.16, 0.94), 0.45, 1.05)
        s.line([(s.sy(-0.97), 0.76), (s.sy(-1.06), 0.92), (s.sy(-1.18), 1.08)])
        for y in (-0.92, 0.06):
            handle(s, y, 0.965)
        mirror(out, 1.02, 0.84, 1.16, (0.21, 0.13, 0.16), far=far)
        return lamps(s, [("head", s.total - 0.84, 0.81, 0.32), ("tail", 0.80, 1.02, 0.6), ("turn", 1.01, 0.98, 0.18)])
    return car("suv", body, cab, (0.365, 0.23, 0.270, 6, 0.004, dict(wide=0.46)), dress)


# --- pickup: crew cab, open bed, stacked vertical lamps, chrome step bumper -----------------------------

def pickup():
    body = dict(
        y=(-2.88, 2.95), width=[(-2.6, 0.985), (-1.72, 1.0), (0, 0.99), (1.95, 1.0), (2.45, 0.975)], depth=(0.26, 0.46), square=(4.5, 3.2), sill=0.50,
        belt=[(-2.88, 1.35), (-1.1, 1.33), (1.0, 1.28), (1.6, 1.25), (2.4, 1.19), (2.95, 1.10)],
        crown=[(-2.88, 1.36), (0.9, 1.33), (1.5, 1.345), (2.4, 1.28), (2.95, 1.14)], crowning=4,
        rear=[(0.30, 0.52), (0.08, 0.56), (0.05, 0.62), (0.03, 0.68), (0.03, 0.74), (0.028, 0.82), (0.024, 1.02), (0.016, 1.20), (0.004, 1.30), (0.02, 1.355)],
        side=[(0.05, 0), (0.012, 0.06), (0.012, 0.16), (0.030, 0.26), (0.030, 0.48), (0.008, 0.72), (0.006, 0.79), (0.026, 0.86), (0.034, 0.96), (0.055, 1)],
        front=[(0.12, 0.46), (0.02, 0.52), (0, 0.62), (0, 0.74), (0.02, 0.80), (0.02, 0.94), (0.03, 1.04), (0.05, 1.09), (0.08, 1.12), (0.14, 1.145)],
        axles=(-1.72, 1.95), hub=0.42, arch=0.495, flare=0.024, inner=0.68, breaks=(-1.16,), far_rows=(0, 1, 6, 9),
        skin={"rear": [(3, "trim")], "front": [(1, "paint_dark")], "side": [(1, "paint_dark")]})
    cab = dict(
        back=(-1.12, -1.08, -0.95, -0.90), front=(1.44, 1.18, 0.64, 0.50),
        lines=[(-0.84, -0.72, "paint", 1), (0.02, 0.0, "glass", 2), (0.15, 0.12, "paint_dark", 1), (1.03, 0.40, "glass", 3), (1.18, 0.50, "paint", 1)],
        half_base=[(-1.08, 0.86), (0, 0.875), (1.18, 0.83)], half_top=[(-0.90, 0.685), (0, 0.705), (0.50, 0.675)],
        roof=[(-0.95, 1.875), (-0.3, 1.925), (0.2, 1.925), (0.64, 1.87)], drop=0.045, bulge=0.035, back_glass=0.80)

    def dress(s, k, out, far):
        # Bed: capped rails, liner and floor.
        rim = [p for p in s.ring_top if p[1] <= -1.155]
        xi, yi, floor = 0.80, -2.79, 0.86
        inner = [(min(p[0], xi), max(p[1], yi), 1.35) for p in rim]
        out.grid([rim, inner], "trim")
        out.grid([inner, [(x, y, floor) for x, y, _ in inner]], "paint_dark")
        out.grid([[(0, yi, floor), (xi, yi, floor)], [(0, -1.155, floor), (xi, -1.155, floor)]], "paint_dark")
        out.grid([[(0, -1.157, floor), (xi, -1.157, floor)], [(0, -1.157, 1.35), (xi, -1.157, 1.35)]], "paint_dark")
        brick(out, (0, -1.20, 1.25), (0.90, -1.09, 1.368), "trim")
        s.patch([(0.80, 0.84), (1.09, 0.84)], [(0.80, 1.31), (1.09, 1.31)], 0.008, "glass")
        s.patch([(0.825, 1.18), (0.98, 1.18)], [(0.825, 1.29), (0.98, 1.29)], 0.022, "lamp_tail")
        s.patch([(0.825, 1.04), (0.98, 1.04)], [(0.825, 1.155), (0.98, 1.155)], 0.022, "lamp_brake")
        s.patch([(0.825, 0.92), (0.98, 0.92)], [(0.825, 1.015), (0.98, 1.015)], 0.022, "lamp_turn_r")
        s.patch([(1.01, 0.87), (1.065, 0.87)], [(1.01, 1.29), (1.065, 1.29)], 0.020, "lamp_tail")
        s.line([(0, 0.765), (0.775, 0.765), (0.775, 1.345)], 0.01)
        if not far:
            s.patch([(0, 0.83), (0.62, 0.83)], [(0, 1.05), (0.66, 1.05)], 0.010, "paint", edge=0.02)
            s.patch([(0, 1.13), (0.14, 1.13)], [(0, 1.205), (0.14, 1.205)], 0.012, "trim")
            s.patch([(0, 1.315), (0.76, 1.315)], [(0, 1.35), (0.76, 1.35)], 0.014, "trim")
            k.patch([(0, 0.93), (1.0, 0.93)], [(0, 0.97), (1.0, 0.97)], 0.012, "lamp_brake", edge=0.004)
            brick(out, (0, -2.93, 0.44), (0.045, -2.6, 0.53), "trim")
        prof = [(-2.93, 0.545), (-2.965, 0.58), (-2.965, 0.70), (-2.945, 0.725), (-2.80, 0.735), (-2.78, 0.545)]
        bar(out, [0.24, 0.72, (0.90, 0.03), (0.985, 0.10)] if not far else [0, 0.72, (0.98, 0.09)], prof, "chrome")
        if not far:
            bar(out, [0, 0.26], [(y + 0.02, z - 0.02) for y, z in prof], "trim")
            out.grid([[(x, y, 0.737) for x in (0.30, 0.76)] for y in (-2.94, -2.83)], "trim")
            out.grid([[(x, y, 0.737) for x in (0, 0.26)] for y in (-2.93, -2.83)], "trim")
        plate(Wall(out, far, y=-2.945 if not far else -2.966), 0.625, "A80", 0.004, frame=False)
        front(s, (0.80, 1.05, 0.58), [(0.62, 0.86), (0.92, 0.86), (1.10, 0.88)], [(0.62, 1.05), (0.92, 1.05), (1.16, 1.06)], (0.62, 0.72, 0.60), bars=2, light=(0.55, 0.9),
              sign=dict(bands=[(0.04, 0.96, 0.86, 0.97), (0.04, 0.96, 0.05, 0.16), (0.04, 0.12, 0.18, 0.84), (0.26, 0.56, 0.32, 0.70), (0.62, 0.90, 0.32, 0.70)]))
        if not far:
            s.cladding(0.05, 0.016, "paint_dark", 0.54)
        door_lines(s, (0.08, 1.06), 0.58, 1.27)
        s.line([(s.sy(-1.13), 0.55), (s.sy(-1.13), 1.32)], 0.014)
        s.line([(s.sy(-0.92), 0.58), (s.sy(-0.92), 1.31)])
        for y in (-0.78, 0.24):
            handle(s, y, 1.15)
        if not far:
            s.patch([(s.sy(-1.0), 0.555), (s.sy(1.2), 0.555)], [(s.sy(-1.0), 0.585), (s.sy(1.2), 0.585)], 0.09, "trim")
        mirror(out, 1.13, 0.88, 1.42, (0.22, 0.13, 0.25), "trim", far)
        return lamps(s, [("head", s.total - 0.88, 0.96, 0.32), ("tail", 0.90, 1.235, 0.2), ("tail", 1.03, 1.08, 0.3), ("turn", 0.90, 0.97, 0.16)])
    return car("pickup", body, cab, (0.42, 0.28, 0.270, 8, 0.004, dict(style="steel_dark", wide=0.50)), dress, open_bed=lambda x, y: y < -1.10)


# --- commercial vehicles --------------------------------------------------------------------------------

def truck_wheel(out, x, y, r, w, far, dual=False):
    """Steel truck wheel. A dual pair is the outer wheel, dished deep, plus a plain inner tyre."""
    rim = r * 0.56
    if far:
        lathe(out, (x, y, r), [(-w * (2.15 if dual else 1), r), (0, r), (-0.02, 0.0)], 8, lambda j: ("rubber", "trim")[j])
        return
    n = 18
    lathe(out, (x, y, r), [(-w, rim), (-w, r - 0.05), (-w + 0.04, r), (-0.04, r), (0, r - 0.05), (-0.005, rim + 0.02)], n, "rubber")
    deep = -0.15 if dual else -0.03
    lathe(out, (x, y, r), [(-0.005, rim + 0.02), (-0.012, rim), (deep, rim - 0.035), (deep - 0.01, 0.15)], n, "rim")
    lathe(out, (x, y, r), [(deep - 0.01, 0.15), (deep + 0.09, 0.115), (deep + 0.11, 0.0)], 10, "steel_dark")
    if dual:
        lathe(out, (x - w - 0.05, y, r), [(-w, rim), (-w, r - 0.05), (-w + 0.04, r), (-0.04, r), (0, r - 0.05)], 14, "rubber")


def truck(name, build):
    lods, marks = [], []
    for far in (False, True):
        out = Mesh()
        extra = build(out, far)
        lods.append([out.obj()])
        if not far:
            marks = extra
    return nl.asset(name, lods[0], lods[1], marks)


def pair(kind, x, y, z, size, facing):
    """Emitters on both sides of the centre line."""
    other = {"turn_r": "turn_l"}.get(kind, kind)
    flip = (-facing[0], facing[1], facing[2])
    return [nl.emit(kind, (x, y, z), size, facing), nl.emit(other, (-x, y, z), size, flip)]


def van():
    """Cutaway delivery van: car-like cab, tall box, roll-up door."""
    cab_body = dict(
        y=(1.0, 3.60), width=[(1.05, 0.99), (2.7, 1.0), (3.2, 0.965)], depth=(0.05, 0.40), square=(6, 2.8), sill=0.46,
        belt=[(1.0, 1.42), (2.1, 1.38), (2.7, 1.27), (3.2, 1.15), (3.60, 1.02)],
        crown=[(1.0, 1.44), (2.2, 1.43), (2.9, 1.30), (3.60, 1.06)], crowning=3,
        rear=[(0, z) for z in (0.46, 0.52, 0.6, 0.72, 0.84, 1.0, 1.1, 1.2, 1.35, 1.42)],
        side=[(0.05, 0), (0.012, 0.06), (0.012, 0.16), (0.030, 0.26), (0.030, 0.48), (0.008, 0.70), (0.006, 0.76), (0.024, 0.84), (0.034, 0.96), (0.055, 1)],
        front=[(0.12, 0.40), (0.02, 0.46), (0, 0.56), (0, 0.68), (0.02, 0.73), (0.02, 0.86), (0.035, 0.94), (0.06, 1.0), (0.10, 1.03), (0.16, 1.055)],
        axles=(2.72,), hub=0.40, arch=0.47, flare=0.02, inner=0.66, ends=6, far_rows=(0, 2, 6, 9),
        skin={"front": [(4, "trim")], "side": [(1, "trim")]})
    cab_top = dict(
        back=(1.02, 1.02, 1.02, 1.02), front=(2.74, 2.44, 1.88, 1.74),
        lines=[(1.14, 1.14, "paint", 1), (2.28, 1.62, "glass", 3), (2.44, 1.74, "paint", 1)],
        half_base=[(1.02, 0.92), (2.44, 0.86)], half_top=[(1.02, 0.80), (1.74, 0.76)], roof=[(1.0, 2.17), (1.5, 2.19), (1.88, 2.13)], bulge=0.03, ends=4)

    def build(out, far):
        s = Shell(cab_body, out, far)
        k = Cabin(s, cab_top, out, far)
        s.build(k.inside)
        k.build()
        front(s, (0.74, 0.90, 0.52), [(0.60, 0.78), (0.84, 0.78), (1.02, 0.80)], [(0.60, 0.92), (0.84, 0.92), (1.06, 0.95)], (0.50, 0.62, 0.55), bars=2)
        door_lines(s, (1.18, 2.22), 0.52, 1.36)
        handle(s, 1.36, 1.22, "trim")
        mirror(out, 1.17, 2.12, 1.62, (0.20, 0.12, 0.34), "trim", far)
        # Box: rounded roof edge, front fairing over the cab, rails and side seams.
        y0, y1, w, z0, z1 = -3.50, 1.32, 1.19, 0.93, 3.08
        prof = [(0, z0), (w, z0), (w, z1 - 0.09), (w - 0.025, z1 - 0.025), (w - 0.09, z1), (0, z1)]
        hull(out, prof, y0, y1, "trailer", front=False)
        nose = lambda y, zb, zt, q: [(0, y, zb), (q, y, zb), (q, y, zt - 0.09), (q - 0.025, y, zt - 0.025), (q - 0.09, y, zt), (0, y, zt)]
        steps = [nose(1.98, 2.24, 2.46, 0.98), nose(1.90, 2.23, 2.68, 1.07), nose(1.70, 2.23, 2.92, 1.15), nose(1.32, 2.23, z1, w)]
        out.grid(steps if not far else [steps[0], steps[2], steps[3]], "trailer")
        out.poly(steps[0][::-1], "trailer")
        out.poly([(0, y1, z0), (0, y1, 2.3), (w, y1, 2.3), (w, y1, z0)], "trailer")
        side = Wall(out, far, x=w)
        side.patch([(y0, z0), (y1, z0)], [(y0, z0 + 0.10), (y1, z0 + 0.10)], 0.014, "steel")
        if not far:
            side.patch([(y0, z1 - 0.17), (y1, z1 - 0.17)], [(y0, z1 - 0.10), (y1, z1 - 0.10)], 0.012, "steel")
            for i in range(1, 8):
                y = lerp(y0, y1, i / 8)
                side.patch([(y - 0.02, z0 + 0.10), (y + 0.02, z0 + 0.10)], [(y - 0.02, z1 - 0.17), (y + 0.02, z1 - 0.17)], 0.008, "trailer", edge=0.012)
            for i in range(6):
                y = lerp(y0 + 0.2, y1 - 0.5, i / 5)
                side.patch([(y, z0 + 0.03), (y + 0.3, z0 + 0.03)], [(y, z0 + 0.08), (y + 0.3, z0 + 0.08)], 0.018, "hazard_white", flat=True)
        # Rear frame around a recessed roll-up door.
        yb, dw, d0, d1 = y0 - 0.06, 1.05, 1.06, 2.80
        brick(out, (dw, yb, z0), (w, y0, z1 - 0.06), "steel")
        brick(out, (0, yb, d1), (dw, y0, z1 - 0.03), "steel")
        brick(out, (0, yb, z0), (dw, y0, d0), "steel")
        slats = []
        n = 8 if not far else 1
        for i in range(n):
            a, b = lerp(d0, d1, i / n), lerp(d0, d1, (i + 1) / n)
            slats += [(y0 - 0.006, a), (y0 - 0.028, a + 0.02), (y0 - 0.028, b - 0.02), (y0 - 0.006, b)] if not far else [(y0 - 0.02, a), (y0 - 0.02, b)]
        out.grid([[(0, y, z), (dw, y, z)] for y, z in slats], "trailer")
        r = Wall(out, far, y=yb)
        door = Wall(out, far, y=y0 - 0.028)
        if not far:
            door.patch([(0, d0 + 0.05), (0.10, d0 + 0.05)], [(0, d0 + 0.14), (0.10, d0 + 0.14)], 0.03, "steel_dark")
            door.patch([(0.55, d0 + 0.06), (0.75, d0 + 0.06)], [(0.55, d0 + 0.09), (0.75, d0 + 0.09)], 0.03, "steel_dark")
        # Tall light sticks in the posts, combination lamps under the sill, marker lights along the header.
        r.patch([(1.085, 1.50), (1.155, 1.50)], [(1.085, 2.30), (1.155, 2.30)], 0.010, "trim")
        r.patch([(1.102, 1.72), (1.138, 1.72)], [(1.102, 2.28), (1.138, 2.28)], 0.024, "lamp_tail")
        r.patch([(1.102, 1.52), (1.138, 1.52)], [(1.102, 1.69), (1.138, 1.69)], 0.024, "lamp_turn_r")
        low = Wall(out, far, y=yb + 0.03)
        low.patch([(0.60, 0.74), (1.16, 0.74)], [(0.60, 0.93), (1.16, 0.93)], 0.01, "trim")
        low.patch([(0.86, 0.775), (1.12, 0.775)], [(0.86, 0.90), (1.12, 0.90)], 0.03, "lamp_brake", edge=0.015)
        low.patch([(0.64, 0.775), (0.82, 0.775)], [(0.64, 0.90), (0.82, 0.90)], 0.03, "lamp_tail", edge=0.015)
        for x in (0, 0.22, 1.08):
            r.patch([(max(0, x - 0.05), 2.915), (x + 0.05, 2.915)], [(max(0, x - 0.05), 2.955), (x + 0.05, 2.955)], 0.022, "lamp_tail", edge=0.01)
        for x, y in ((0, 1.99), (0.24, 1.99), (0.80, 1.99)):
            brick(out, (max(0, x - 0.05), y - 0.03, 2.38), (x + 0.05, y + 0.02, 2.42), "lamp_marker")
        plate(Wall(out, far, y=yb), 0.80, "HU8", 0.02)
        # Chassis, step bumper, flaps and dual rear wheels.
        brick(out, (0.36, -3.3, 0.62), (0.46, 1.3, 0.93), "trim")
        brick(out, (0, -1.0, 0.45), (0.95, 0.75, 0.93), "trim")
        bar(out, [0, 1.12], [(-3.64, 0.48), (-3.64, 0.60), (-3.30, 0.60), (-3.30, 0.48)], "steel_dark")
        if not far:
            for x in (0.40, 0.95):
                brick(out, (x, -3.50, 0.58), (x + 0.07, -3.38, 0.93), "steel_dark")
            step = Wall(out, far, y=-3.64)
            for x in (0.06, 0.42, 0.78):
                step.patch([(x, 0.515), (x + 0.28, 0.515)], [(x, 0.555), (x + 0.28, 0.555)], 0.005, "hazard_white", flat=True)
        brick(out, (0.56, -2.32, 0.18), (1.13, -2.30, 0.88), "rubber")
        truck_wheel(out, 1.0, 2.72, 0.40, 0.24, far)
        truck_wheel(out, 1.15, -1.75, 0.40, 0.24, far, dual=True)
        head = s.lift(s.total - 0.84, 0.86, 0.02)
        marks = pair("head", *head, 0.3, FRONT) + pair("tail", 1.12, yb - 0.04, 2.0, 0.3, REAR) + pair("tail", 0.86, yb - 0.02, 0.84, 0.4, REAR)
        marks += pair("turn_r", 1.12, yb - 0.04, 1.605, 0.14, REAR) + pair("tail", 1.08, yb - 0.04, 2.935, 0.1, REAR)
        marks += [nl.emit("tail", (0, yb - 0.04, 2.935), 0.3, REAR), nl.emit("marker", (0, 2.03, 2.40), 0.3, FRONT)] + pair("marker", 0.80, 2.03, 2.40, 0.1, FRONT)
        return marks
    return truck("van", build)


def semi():
    """Aero sleeper tractor with a 53 ft sheet-and-post trailer, modelled as one rigid mesh."""
    body = dict(
        y=(6.30, 10.75), width=[(6.35, 1.20), (8.5, 1.20), (9.6, 1.14), (10.25, 1.05)], depth=(0.05, 0.50), square=(8, 2.5), sill=0.96,
        belt=[(6.30, 1.96), (8.3, 1.93), (9.0, 1.72), (9.9, 1.56), (10.5, 1.40), (10.75, 1.30)],
        crown=[(6.30, 2.0), (8.5, 1.98), (9.4, 1.87), (10.3, 1.68), (10.75, 1.42)], crowning=2.2,
        rear=[(0, lerp(0.96, 1.96, i / 9)) for i in range(10)],
        side=[(0.03, 0), (0.008, 0.06), (0.0, 0.18), (0.0, 0.32), (0.0, 0.48), (0.008, 0.64), (0.02, 0.76), (0.045, 0.87), (0.08, 0.95), (0.13, 1)],
        front=[(0.10, 0.34), (0.01, 0.40), (0, 0.56), (0, 0.68), (0.03, 0.74), (0.04, 0.95), (0.06, 1.12), (0.09, 1.24), (0.14, 1.34), (0.22, 1.41)],
        axles=(9.62,), hub=0.52, arch=0.61, flare=0.0, inner=0.72, ends=6, far_ends=3, far_rows=(0, 7, 9), skin={"front": [(1, "trim")]})
    top = dict(
        back=(6.32, 6.32, 6.32, 6.32), front=(9.02, 8.62, 8.32, 8.12),
        lines=[(7.10, 7.10, "paint", 1), (7.52, 7.52, "glass", 1), (7.66, 7.66, "paint", 1), (8.42, 8.00, "glass", 2), (8.62, 8.12, "paint", 1)],
        half_base=[(6.3, 1.17), (8.0, 1.15), (8.62, 1.03)], half_top=[(6.3, 1.12), (7.6, 1.08), (8.12, 0.99)],
        roof=[(6.3, 2.96), (7.6, 2.95), (8.32, 2.86)], bulge=0.03, ends=4)

    def tape(wall, a0, a1, z, count, height=0.05):
        """Conspicuity tape, alternating white and red."""
        step = (a1 - a0) / count
        for i in range(count):
            a = a0 + i * step
            for b, c, name in ((0, 0.6, "hazard_white"), (0.64, 0.96, "lamp_tail")):
                wall.patch([(a + b * step, z), (a + c * step, z)], [(a + b * step, z + height), (a + c * step, z + height)], 0.004, name, flat=True)

    def build(out, far):
        s = Shell(body, out, far)
        k = Cabin(s, {**top, "roof_mat": None if far else "paint"}, out, far)  # the fairing hides the roof
        s.build(k.inside)
        k.build()
        front(s, (0.78, 1.26, 0.56), [(0.66, 0.92), (0.92, 0.92), (1.14, 0.95)], [(0.66, 1.10), (0.92, 1.12), (1.24, 1.18)], (0.42, 0.62, 0.70), bars=5)
        door_lines(s, (7.60, 8.55), 1.0, 1.9)
        handle(s, 7.78, 1.72, "trim")
        # Roof fairing up to trailer height, side extenders behind the sleeper.
        def hood(y, w, zb, zt, r):
            return [(w, y, zb), (w, y, zt - r), (w - r * 0.3, y, zt - r * 0.3), (w - r, y, zt), (0, y, zt + 0.03)]
        rows = [hood(8.36, 0.80, 2.80, 2.84, 0.02), hood(8.18, 0.92, 2.80, 3.02, 0.12), hood(7.80, 1.02, 2.84, 3.40, 0.2), hood(7.30, 1.09, 2.86, 3.72, 0.22),
                hood(6.75, 1.13, 2.86, 3.93, 0.2), hood(6.30, 1.15, 2.86, 4.0, 0.18)]
        out.grid(rows if not far else rows[::3] + rows[-1:], "paint")
        out.poly(rows[-1] + [(0, 6.30, 2.86)], "trim")
        brick(out, (1.13, 5.86, 1.05), (1.19, 6.34, 3.80), "paint")
        out.grid([[(0, 6.31, 1.0), (1.15, 6.31, 1.0)], [(0, 6.31, 2.95), (1.15, 6.31, 2.95)]], "trim")
        for x in (0.20, 0.62) if not far else ():
            blob(out, (x, 8.34, 2.90), (0.12, 0.12, 0.05), "lamp_marker", n=8, m=4)
        blob(out, (0.0, 8.36, 2.90), (0.12, 0.12, 0.05), "lamp_marker", n=8 if not far else 4, m=4 if not far else 2)
        # Stacks, tanks, steps, frame and fifth wheel.
        sides = 12 if not far else 5
        ring = lambda x, y, z, r: [(x + r * math.cos(2 * math.pi * i / sides), y + r * math.sin(2 * math.pi * i / sides), z) for i in range(sides + 1)]
        out.grid([ring(0.94, 6.02, 1.0, 0.09), ring(0.94, 6.02, 2.7, 0.09), ring(0.94, 6.02, 2.75, 0.065), ring(0.94, 5.98, 4.12, 0.065), ring(0.94, 5.92, 4.22, 0.065)] if not far else
                 [ring(0.94, 6.02, 1.0, 0.08), ring(0.94, 5.95, 4.2, 0.065)], "chrome")
        tank = lambda y, r: [(0.90 + r * math.cos(2 * math.pi * i / sides), y, 0.66 + r * math.sin(2 * math.pi * i / sides)) for i in range(sides + 1)]
        out.grid([tank(8.75, 0), tank(8.75, 0.27), tank(8.72, 0.30), tank(6.98, 0.30), tank(6.95, 0.27), tank(6.95, 0)] if not far else [tank(8.75, 0.3), tank(6.95, 0.3)], "chrome")
        if not far:
            for z in (0.50, 0.80):
                brick(out, (1.12, 7.85, z), (1.24, 8.55, z + 0.04), "steel_dark")
        brick(out, (0, 3.0, 0.74), (0.48, 10.0, 0.98), "trim")
        if not far:
            brick(out, (0, 4.15, 1.0), (0.50, 5.10, 1.14), "steel_dark")
            brick(out, (0.62, 3.10, 0.22), (1.24, 3.12, 1.0), "rubber")
        for y in (5.16, 3.84):
            truck_wheel(out, 1.25, y, 0.51, 0.27, far, dual=True)
        truck_wheel(out, 1.20, 9.62, 0.52, 0.30, far)
        mirror(out, 1.36, 8.42, 2.38, (0.20, 0.13, 0.52), "trim", far)
        # Trailer: box, posts, rails, skirt, landing gear and tandem.
        y0, y1, w, z0, z1 = -10.68, 5.36, 1.295, 1.16, 4.10
        prof = [(0, z0), (w, z0), (w, z1 - 0.05), (w - 0.05, z1), (0, z1)]
        hull(out, prof, y0, y1, "trailer")
        side = Wall(out, far, x=w)
        side.patch([(y0, z0), (y1, z0)], [(y0, z0 + 0.17), (y1, z0 + 0.17)], 0.012, "steel")
        if not far:
            side.patch([(y0, z1 - 0.16), (y1, z1 - 0.16)], [(y0, z1 - 0.05), (y1, z1 - 0.05)], 0.012, "steel", edge=0.01)
            for i in range(1, 36):
                y = lerp(y0, y1, i / 36)
                out.grid([[(w, y - 0.035, z), (w + 0.018, y - 0.022, z), (w + 0.018, y + 0.022, z), (w, y + 0.035, z)] for z in (z0 + 0.17, z1 - 0.16)], "trailer")
            tape(Wall(out, far, x=w + 0.012), y0 + 0.1, y1 - 0.1, z0 + 0.06, 20)
            side.patch([(-2.75, z0 + 0.12), (-2.55, z0 + 0.12)], [(-2.75, z0 + 0.16), (-2.55, z0 + 0.16)], 0.034, "lamp_marker", edge=0.012)
            for y in (2.45,):
                brick(out, (0.88, y, 0.30), (1.0, y + 0.12, 1.16), "steel_dark")
                brick(out, (0.80, y - 0.08, 0.26), (1.08, y + 0.2, 0.30), "steel_dark")
        else:
            tape(Wall(out, far, x=w + 0.012), y0 + 0.1, y1 - 0.1, z0 + 0.05, 5, 0.07)
        for y in (y0 + 0.2, y1 - 0.2):
            side.patch([(y - 0.10, z1 - 0.13), (y + 0.10, z1 - 0.13)], [(y - 0.10, z1 - 0.08), (y + 0.10, z1 - 0.08)], 0.034, "lamp_marker", edge=0.012)
        skirt = [[(1.20, -6.55, 0.42), (1.20, -6.2, 0.36), (1.20, 1.3, 0.36), (1.14, 1.75, 0.42)], [(1.24, -6.55, z0), (1.24, -6.2, z0), (1.24, 1.3, z0), (1.18, 1.75, z0)]]
        out.grid(skirt, "trailer")
        if not far:
            out.grid([row[::-1] for row in skirt], "trim")
        brick(out, (0.36, -9.9, 0.86), (0.48, 1.9, z0), "trim")
        for y in (-7.55, -8.80):
            truck_wheel(out, 1.25, y, 0.51, 0.27, far, dual=True)
            if not far:
                brick(out, (0, y - 0.07, 0.44), (0.62, y + 0.07, 0.58), "trim")
        brick(out, (0.60, -9.56, 0.20), (1.26, -9.54, 1.08), "rubber")
        # Rear: steel frame, two doors with lock rods, full-width light bar in the sill, underride guard.
        yb = y0 - 0.05
        brick(out, (1.17, yb, z0 - 0.04), (w, y0, z1 - 0.02), "steel")
        brick(out, (0, yb, z1 - 0.21), (1.17, y0, z1 - 0.02), "steel")
        brick(out, (0, yb - 0.02, z0 - 0.08), (w, y0, z0 + 0.15), "steel_dark")
        door, sill, head = Wall(out, far, y=y0), Wall(out, far, y=yb - 0.02), Wall(out, far, y=yb)
        door.patch([(0.008, z0 + 0.16), (1.165, z0 + 0.16)], [(0.008, z1 - 0.215), (1.165, z1 - 0.215)], 0.022, "trailer")
        if not far:
            for x in (0.30, 0.86):
                rod = lambda z: [(x + 0.017 * math.cos(-math.pi * i / 5), y0 - 0.055 + 0.017 * math.sin(-math.pi * i / 5), z) for i in range(5, -1, -1)]
                out.grid([rod(z0 + 0.1), rod(z1 - 0.1)], "steel")
                for z in (z0 + 0.20, 1.95, 2.75, 3.45, z1 - 0.27):
                    door.patch([(x - 0.05, z), (x + 0.05, z)], [(x - 0.05, z + 0.055), (x + 0.05, z + 0.055)], 0.045, "steel_dark")
                door.patch([(x - 0.22, 1.72), (x + 0.02, 1.72)], [(x - 0.22, 1.755), (x + 0.02, 1.755)], 0.075, "steel_dark")
            for z in (1.50, 2.10, 2.70, 3.30, 3.75):
                door.patch([(1.04, z), (1.175, z)], [(1.04, z + 0.075), (1.175, z + 0.075)], 0.034, "steel")
            head.patch([(1.18, z1 - 0.36), (1.23, z1 - 0.36)], [(1.18, z1 - 0.06), (1.23, z1 - 0.06)], 0.004, "hazard_white", flat=True)
            head.patch([(0.93, z1 - 0.06), (1.18, z1 - 0.06)], [(0.93, z1 - 0.03), (1.18, z1 - 0.03)], 0.004, "hazard_white", flat=True)
        sill.patch([(0, z0 + 0.075), (1.27, z0 + 0.075)], [(0, z0 + 0.115), (1.27, z0 + 0.115)], 0.018, "lamp_tail", edge=0.01)
        sill.patch([(0.70, z0 - 0.045), (0.98, z0 - 0.045)], [(0.70, z0 + 0.045), (0.98, z0 + 0.045)], 0.020, "lamp_brake", edge=0.02)
        sill.patch([(1.03, z0 - 0.045), (1.24, z0 - 0.045)], [(1.03, z0 + 0.045), (1.24, z0 + 0.045)], 0.020, "lamp_turn_r", edge=0.02)
        for x in (0, 0.17, 1.20):
            head.patch([(max(0, x - 0.05), z1 - 0.145), (x + 0.05, z1 - 0.145)], [(max(0, x - 0.05), z1 - 0.095), (x + 0.05, z1 - 0.095)], 0.022, "lamp_tail", edge=0.012)
        bar(out, [0, 1.16], [(yb, 0.50), (yb, 0.61), (yb + 0.10, 0.61), (yb + 0.10, 0.50)], "steel")
        brick(out, (0.52, yb + 0.02, 0.58), (0.62, yb + 0.12, z0), "steel_dark")
        guard = Wall(out, far, y=yb)
        tape(guard, 0.02, 1.14, 0.53, 2 if not far else 1)
        plate(Wall(out, far, y=yb - 0.02), 0.93, "0UA", 0.0)
        if not far:
            brick(out, (0, yb, 0.83), (0.18, yb + 0.02, z0), "trim")
        lamp = s.lift(s.total - 0.95, 1.03, 0.02)
        marks = pair("head", *lamp, 0.36, FRONT) + [nl.emit("tail", (0, yb - 0.05, z0 + 0.095), 0.8, REAR)] + pair("tail", 0.90, yb - 0.05, z0 + 0.05, 0.6, REAR)
        marks += pair("turn_r", 1.135, yb - 0.05, z0, 0.2, REAR) + pair("tail", 1.20, yb - 0.03, z1 - 0.12, 0.1, REAR) + [nl.emit("tail", (0, yb - 0.03, z1 - 0.12), 0.4, REAR)]
        for y in (y0 + 0.2, y1 - 0.2):
            marks += pair("marker", w + 0.04, y, z1 - 0.105, 0.2, (1, 0, 0))
        marks += pair("marker", w + 0.04, -2.65, z0 + 0.14, 0.2, (1, 0, 0)) + [nl.emit("marker", (0, 8.43, 2.90), 0.12, FRONT)] + pair("marker", 0.62, 8.41, 2.90, 0.12, FRONT)
        return marks
    return truck("semi", build)


FLEET = {f.__name__: f for f in (sedan, ev, coupe, suv, pickup, van, semi)}


VIEWS = ((0, -1, 0.10), (0.62, -1, 0.28), (1, 0, 0.07), (0.7, 1, 0.28))


def stills(root, folder):
    """Rear, rear three-quarter, side and front three-quarter views of both levels of detail."""
    nl.preview(root, folder, VIEWS)
    name, (near, far) = root.name, (next(o for o in root.children if o.name.endswith(s)) for s in ("_LOD0", "_LOD1"))
    names = near.name, far.name
    root.name, near.name, far.name = f"{name}_far", "hidden_LOD1", "shown"
    nl.preview(root, folder, VIEWS, (640, 400))
    root.name, far.name, near.name = name, names[1], names[0]


only, folder = nl.args()
nl.reset()
roots = [make() for name, make in FLEET.items() if not only or name in only]
for m in bpy.data.materials:
    m.use_backface_culling = True  # inside-out faces show up as holes in the stills
if folder:
    for root in roots:
        stills(root, folder)
if not only:
    nl.export("traffic.glb")
