"""Parts every car needs, fitted to its body sheet: lamps, grilles, mirrors, wings, exhausts, arches and seats."""
import math

import numpy as np
from mathutils import Matrix, Vector

import nl
from coach import ARCH_R, HUB_Z, Skin, Trim, arc, dense, face, grid, lathe, outward, rounded, smooth, spline, strip, turned

SLAT = [(0, -.004), (.035, -.004), (.035, .004), (0, .004), (-.006, 0)]
BLADE = [(-.012, .007), (.14, .007), (.14, -.007), (-.006, -.005), (-.014, .001)]


def tilt(a, axis="X"):
    return Matrix.Rotation(math.radians(a), 4, axis)


def slab(outline, x0, x1, material, bev=0.0):
    """Plate cut from a (y, z) outline, between two values of x."""
    n = len(outline)
    v = [(x, y, z) for x in (x0, x1) for y, z in outline]
    ob = outward(nl.mesh(v, [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], material))
    return nl.bevel(ob, bev, 1) if bev else ob


def block(size, at, material, bev=.01, turn=None):
    ob = nl.box(size, (0, 0, 0), material, bev, 2)
    ob.matrix_world = Matrix.Translation(at) @ (turn or Matrix.Identity(4))
    return nl.apply(ob)


def mirror_glass(corners):
    """Door or cabin mirror face, UVs from the middle outwards as the engine's rear view expects."""
    ob = nl.mesh(corners, [tuple(range(len(corners)))], "mirror")
    p = np.array(corners, float)
    lo, hi = p.min(0), p.max(0)
    layer = ob.data.uv_layers.new(name="UVMap")
    for li, vi in enumerate(ob.data.polygons[0].vertices):
        layer.data[li].uv = ((p[vi][0] - lo[0]) / (hi[0] - lo[0]) - .5, (p[vi][2] - lo[2]) / (hi[2] - lo[2]) - .5)
    if ob.data.polygons[0].normal.y > 0:
        ob.data.flip_normals()
    return ob


def door_mirror(style, at, shell="paint"):
    """Right door mirror. `at` is where it meets the body: x, y and height of the belt."""
    x0, y0, z0 = at
    parts = []
    if style == "stalk":
        # A small pod far out on a thin arm.
        c = Vector((x0 + .135, y0 - .02, z0 + .165))
        parts.append(strip(spline([(x0 - .02, y0 + .05, z0 - .01), (x0 + .05, y0 + .045, z0 + .10), c + Vector((-.02, .03, -.02))], .02),
                           [(-.020, -.005), (.020, -.005), (.026, 0), (.020, .005), (-.020, .005)], "piano", up=(-.8, 0, .6)))
        half, tall, deep, corner = .082, .036, .075, .022
    else:
        c = Vector((x0 + (.150 if style == "box" else .175), y0, z0 + (.085 if style == "box" else .098)))
        foot = [(x0 - .015, y0 - .01, z0 + .005), (x0 + .035, y0 - .012, z0 + .030), (x0 + .075, y0 - .012, z0 + .055)]
        parts.append(strip(spline(foot, .02), [(-.036, -.012), (.030, -.012), (.040, 0), (.030, .012), (-.036, .012)], "piano" if style != "box" else shell, up=(-.6, 0, .8)))
        half, tall, deep, corner = (.090, .056, .085, .016) if style == "box" else (.092, .044, .105, .030)
    out = rounded([(-half * .96, -tall), (half * .92, -tall * .90), (half, tall * .80), (-half * .90, tall)], corner, 4)
    rake = -.28 if style != "box" else -.10
    ring = lambda y, k: [c + Vector((x * k, y + rake * x * k, z * k)) for x, z in out]
    steps = [(-.045, .95), (-.052, .975), (-.049, .995), (-.037, 1), (deep * .10, .985), (deep * .45, .90), (deep * .72, .72), (deep * .92, .42), (deep, .06)]
    if style == "box":
        steps = [(-.045, .95), (-.052, .975), (-.049, .995), (-.037, 1), (deep * .45, .98), (deep * .80, .88), (deep * .96, .66), (deep, .30)]
    case = outward(nl.loft([ring(y, k) for y, k in steps], shell))
    case.data.materials.append(nl.mat("piano"))
    n = len(out)
    for f in case.data.polygons:
        if f.index < n * 2 or (style != "box" and out[f.index % n][1] < -tall * .5):
            f.material_index = 1
    parts += [case, mirror_glass(ring(-.0455, .955))]
    if style != "stalk":
        parts.append(strip([c + Vector((half * u, deep * d + rake * half * u, 0)) for u, d in ((-.2, .93), (.35, .74), (.82, .28), (.98, -.05))],
                           [(-.004, -.0022), (.004, -.0022), (.004, .0022), (-.004, .0022)], "lamp_turn_r"))
    return parts


class Car:
    """One car being built: its sheet, the trim cut into it, and the loose parts of its right half."""

    def __init__(self, name, sheet, front, rear, axles, hub_x=(.838, .832), arch=ARCH_R, hub=HUB_Z):
        self.name, self.sheet, self.front, self.rear, self.axles, self.hub_x, self.arch_r, self.hub = name, sheet, front, rear, axles, hub_x, arch, hub
        self.trim = Trim(sheet, front, rear, hub)
        self.parts, self.whole, self.lamps, self.marks = [], [], [], []
        # Outlines of the glass, windshield then door, that the cabin is built up to.
        self.panes = []

    # -- cutting into the body

    def area(self, uv, material, depth=0.0, wall=None, push=None):
        self.trim.area(uv, material, depth, wall, push=push)

    def pocket(self, uv, material="trim", push=(0, -.10, 0), wall="trim"):
        self.trim.area(uv, material, 0, wall, push=push)

    def seam(self, uv, width=.007, closed=False, material="trim", depth=.010):
        self.trim.line(uv, width, material, depth, closed)

    def pane(self, uv, seal=.012):
        """Window flush with the body inside a black seal. One that starts and ends on the centreline is half a window."""
        self.trim.area(uv, "glass")
        self.trim.line(uv, seal, depth=.003, closed=uv[0][1] > 0 or uv[-1][1] > 0)
        self.panes.append(self.sheet.at(uv))

    def patch(self, where, corners, material, depth=.004, radius=.010, wall=None, push=None, step=.03):
        """Rounded polygon in a view's own coordinates."""
        uv = getattr(self.trim, where)(dense(rounded(corners, radius, 3), step, True))
        self.trim.area(uv, material, depth, wall or ("trim" if material != "paint" else None), push=push)

    def opening(self, y):
        self.trim.opening(y, self.arch_r)

    def skirt(self, height, nose, tail, material="trim", depth=.004):
        """Dark band round the bottom of the body. `height` is (front, rear) along the sill; `nose` and `tail` list (s, z)."""
        t, n, m = self.trim, self.sheet.n, self.sheet.m
        f, r = self.axles
        lo = t.side(dense([(f - .16, height[0]), (f - .41, height[0]), (r + .42, height[1]), (r + .17, height[1])], .06))
        t.area([*lo, (lo[-1][0], n), (lo[0][0], n)], material, depth)
        lo = t.nose(dense(nose, .05))
        t.area([*lo, (lo[-1][0], n), (0, n), (0, 0)], material, depth)
        lo = t.tail(dense(tail, .05))
        t.area([*lo, (lo[-1][0], n), (m, n), (m, 0)], material, depth)

    def door(self, front, rear, sill, handle=None):
        """Shut line of a door: `front` and `rear` run down from the belt, `sill` is the height between them."""
        t = self.trim
        a, b = front[-1], rear[-1]
        path = [*spline([*front, (a[0] - .005, sill + .10)], .03), *rounded([(a[0] - .005, sill + .10), (a[0] - .03, sill), (a[0] - .16, sill)], [0, .05, 0], 4)[1:],
                *dense([(a[0] - .20, sill), (b[0] + .16, sill)], .06), *rounded([(b[0] + .12, sill), (b[0], sill), (b[0], sill + .12)], [0, .08, 0], 4)[1:],
                *spline([(b[0], sill + .12), *reversed(rear)], .03)[1:]]
        t.line(t.side(path), .007, depth=.010)
        if handle:
            y, z = handle
            t.line(t.side(dense(rounded([(y + .10, z - .012), (y + .10, z + .012), (y - .10, z + .016), (y - .10, z - .008)], .010, 3), .03, True)), .004, depth=.004, closed=True)
            self.parts.append(strip([(self.at_side(y + dy, z + .002)[0] + dx, y + dy, z + .002) for dy, dx in ((.080, -.004), (.060, .012), (-.060, .012), (-.080, -.004))],
                                    [(-.004, -.010), (.006, -.010), (.008, .008), (-.004, .010)], "paint"))

    # -- finding the surface

    def at_nose(self, s, z):
        return self.sheet.at(self.trim.nose([(s, z)]))[0]

    def at_tail(self, s, z):
        return self.sheet.at(self.trim.tail([(s, z)]))[0]

    def at_side(self, y, z):
        return self.sheet.at(self.trim.side([(y, z)]))[0]

    def at_top(self, x, y):
        return self.sheet.at(self.trim.top([(x, y)]))[0]

    # -- parts that follow a bumper

    def ribbon(self, end, run, profile, material, inset=0.0):
        """Sweep a (depth, height) profile round a bumper. `run` lists (s, z) out from the centreline."""
        plan = self.front if end == "nose" else self.rear
        path = [(*plan.at(s, inset), z) for s, z in run]
        self.parts.append(strip(path if end == "nose" else path[::-1], profile, material))

    def on_skin(self, end, run, profile, material, proud=0.0):
        """The same, laid on the bodywork itself rather than on the bumper outline."""
        path = [self.at_nose(s, z) if end == "nose" else self.at_tail(s, z) for s, z in run]
        way = 1 if end == "nose" else -1
        path = [(p[0], p[1] + way * proud, p[2]) for p in path]
        self.parts.append(strip(path if end == "nose" else path[::-1], profile, material))

    def slats(self, end, zs, reach, inset=.040, material="piano", profile=SLAT):
        for z in zs:
            self.ribbon(end, [(s, z) for s in np.linspace(0, reach(z) if callable(reach) else reach, 14)], profile, material, inset)

    def bars(self, end, at, z0, z1, inset=.030, material="piano", width=.008):
        """Upright grille bars."""
        plan = self.front if end == "nose" else self.rear
        for s in at:
            x, y = plan.at(s, inset)
            a, b = (f(s) if callable(f) else f for f in (z0, z1))
            self.parts.append(nl.box((width, .03, b - a), (x, y - (.012 if end == "nose" else -.012), (a + b) / 2), material, 0))

    def mesh_grille(self, end, s0, s1, z0, z1, pitch=.030, inset=.050, material="steel_dark"):
        """Diamond wire mesh, as two sets of thin bars."""
        plan = self.front if end == "nose" else self.rear
        low, high = (f if callable(f) else (lambda s, f=f: f) for f in (z0, z1))
        for way in (-1, 1):
            for s in np.arange(s0 - .4, s1 + .4, pitch * 1.4):
                q = np.linspace(s, s + way * .42, 9)
                z = low(0) + np.linspace(0, .42, 9)
                keep = [(a, b) for a, b in zip(q, z) if s0 <= a <= s1 and low(a) <= b <= high(a)]
                if len(keep) > 1:
                    self.parts.append(strip([(*plan.at(a, inset), b) for a, b in keep], [(-.003, -.002), (.003, -.002), (.003, .002), (-.003, .002)], material))

    def beam(self, s, z, r, depth=.045, ring=None, axis=(.10, 1, 0), bulb="lamp_head"):
        """Projector lamp set back in its housing, with an optional light ring round it."""
        p = Vector(self.at_nose(s, z)) - Vector(axis).normalized() * depth
        self.parts.append(turned(lathe([(-.05, r * .5), (-.03, r * 1.02), (.006, r * 1.04), (.010, r), (.010, r * .88), (.002, r * .82)], "chrome", 28), p, axis))
        self.parts.append(turned(lathe([(.001, r * .82), (.008, r * .62), (.011, r * .34), (.012, .0001)], bulb, 22), p, axis))
        if ring:
            self.parts.append(turned(lathe([(.004, r * 1.06), (.012, r * 1.10), (.012, r * 1.22), (.004, r * 1.26)], ring, 32), p, axis))

    def round_tail(self, s, z, r, depth=.02, lit="lamp_tail", core="lamp_brake"):
        p = Vector(self.at_tail(s, z)) + Vector((0, depth, 0))
        axis = (.06, -1, 0)
        self.parts.append(turned(lathe([(-.03, r * 1.10), (.016, r * 1.10), (.020, r * 1.06), (.020, r * .98), (.004, r * .93)], "chrome", 30), p, axis))
        self.parts.append(turned(lathe([(.004, r * .93), (.012, r * .86), (.012, r * .62), (.002, r * .56)], lit, 30), p, axis))
        self.parts.append(turned(lathe([(.002, r * .56), (.002, r * .46)], "piano", 30), p, axis))
        self.parts.append(turned(lathe([(.002, r * .46), (.010, r * .30), (.012, .0001)], core, 24), p, axis))

    # -- on top

    def scoop(self, half, y0, y1, tall, x=0.0, material="paint", square=.6):
        """Raised intake open towards the front, sinking back into the panel behind it."""
        rows = []
        for k in np.linspace(0, 1, 9):
            y = y0 + (y1 - y0) * k
            h = tall * (1 - smooth(.35, 1, k)) + .002
            w = half * (1 - .12 * k)
            rows.append([(x + u * w, y + (.0 if v < 1 else .05 * tall / .06 * (1 - k)), float(self.at_top(abs(x + u * w), y)[2]) - .004 + h * v)
                         for u, v in ((-1, 0), (-1, square), (-.93, .92), (-.75, 1), (0, 1.06), (.75, 1), (.93, .92), (1, square), (1, 0))])
        parts = self.parts if x else self.whole
        parts.append(face(grid(rows, material), (x, (y0 + y1) / 2, 5)))
        mouth = [Vector(p) + Vector((0, -.03, 0)) for p in rows[0]]
        parts.append(face(nl.mesh(mouth, [tuple(range(len(mouth)))], "trim"), (x, y0 + 3, 1)))
        parts.append(strip([Vector(p) for p in rows[0]], [(-.004, -.004), (.004, -.004), (.004, .004), (-.004, .004)], "piano", up=(0, 1, 0)))

    def louvres(self, x0, x1, ys, chord=.05, lift=.016, material="trim", rake=.35, x1_at=None):
        """Slats lying across a panel seen from above."""
        for y in ys:
            end = x1_at(y) if x1_at else x1
            path = [self.at_top(x, y) + np.array([0, 0, lift]) for x in np.linspace(x0, end, 9)]
            self.parts.append(strip(path, [(-chord / 2, chord / 2 * rake + .003), (-chord / 2, chord / 2 * rake - .003), (chord / 2, -chord / 2 * rake - .003), (chord / 2, -chord / 2 * rake + .003)], material))

    def gills(self, ys, z0, z1, lean=.0, depth=.024, wide=.022, material="trim"):
        """Upright slots in a flank."""
        for y in ys:
            self.patch("side", [(y + wide / 2, z0), (y - wide / 2, z0), (y - wide / 2 - lean, z1), (y + wide / 2 - lean, z1)], material, depth, .006)

    # -- running gear

    def arches(self, lip="paint", proud=0.0, liner=.62):
        """Both wheel openings. The tub reaches in as far as `liner`, which has to stay under the bodywork."""
        for y in self.axles:
            self.opening(y)
            self.parts += self.arch(y, lip, proud, liner)

    def arch(self, y, lip, proud, liner):
        """Lip, returned flange and liner of one wheel opening."""
        r0, pts, out = self.arch_r, [], []
        for yy, z in arc(y, r0, -30, 210, 56, self.hub):
            h = self.sheet.cast((3, yy, z), (-1, 0, 0))
            if h is not None and (not proud or z > .185):
                pts.append((self.sheet.at(h)[0][0], yy, z))
        ring = lambda dx, r: [(p[0] + dx, y + (p[1] - y) * r / r0, self.hub + (p[2] - self.hub) * r / r0) for p in pts]
        flat = lambda x, r: [(x, y + (p[1] - y) * r / r0, self.hub + (p[2] - self.hub) * r / r0) for p in pts]
        if proud:
            # A bolted-on flare standing clear of the panel.
            out.append(nl.loft([ring(-.004, r0 + .066), ring(proud * .55, r0 + .058), ring(proud, r0 + .034), ring(proud * 1.1, r0 + .004), ring(proud * 1.05, r0 - .008), ring(-.035, r0 - .010)],
                               lip, closed_ring=False, caps=False))
        else:
            out.append(nl.loft([ring(-.0005, r0 + .001), ring(.0035, r0 - .001), ring(.0035, r0 - .006), ring(-.004, r0 - .010), ring(-.035, r0 - .010)], lip, closed_ring=False, caps=False))
        out.append(nl.loft([ring(-.035, r0 - .010), flat(max(.80, liner + .01), r0 - .004), flat(liner, r0 - .006), flat(liner, .02)], "trim", closed_ring=False, caps=False))
        c = Vector((.75, y, self.hub))
        for ob in out:
            away = sum(1 if (c - f.center).dot(f.normal) > 0 else -1 for f in ob.data.polygons)
            if away < 0:
                ob.data.flip_normals()
        return out

    def calipers(self, material="caliper"):
        """Brake calipers stay with the body so they do not spin."""
        k = self.hub / HUB_Z
        for y, x, a0 in ((self.axles[0], self.hub_x[0], 150), (self.axles[1], self.hub_x[1], 30)):
            ring = []
            for a in np.radians(np.linspace(a0 - 27, a0 + 27, 9)):
                f = 1 - .175 * abs(math.degrees(a) - a0) / 27
                ring.append([(x + dx, y + k * r * math.cos(a), self.hub + k * r * math.sin(a)) for dx, r in
                             ((-.075, .118), (-.004, .118), (.008, .130), (.008, .118 + .080 * f), (-.004, .211 * (.94 + .06 * f)), (-.075, .211 * (.94 + .06 * f)))])
            self.parts.append(outward(nl.loft(ring, material)))

    def floor(self, front=.148, rear=.262):
        """Flat underbody rising into the diffuser."""
        f, r = self.axles
        tip, tail = self.front.p[0][1], self.rear.p[0][1]
        ramp = [(tail + .23, rear), (tail + .34, (front + rear) / 2), (r - .54, front + .012), (r - .38, front + .002), (r + .42, front), (f - .42, front), (f + .44, front), (tip - .12, front + .002)]
        wide = [.56, .62, .64, .60, .60, .60, .60, .44]
        self.parts.append(nl.mesh([(x, y, z) for (y, z), w in zip(ramp, wide) for x in (0, w)], [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(7)], "trim"))
        self.parts.append(nl.mesh([(.60, r + .39, front + .001), (.86, r + .39, front + .001), (.86, f - .40, front + .001), (.60, f - .40, front + .001)], [(0, 3, 2, 1)], "trim"))

    def splitter(self, reach=1.12, z=.134, out=.004, material="trim", profile=BLADE):
        self.ribbon("nose", [(s, z) for s in np.linspace(0, reach, 26)], profile, material, -out)

    def sills(self, z=.150, out=.020, material="trim", profile=BLADE):
        f, r = self.axles
        ys = np.linspace(f - .415, r + .415, 24)
        plan = [(self.at_side(y, .20)[0], y) for y in ys]
        self.parts.append(strip([(x + out * smooth(0, .12, min(y - ys[-1], ys[0] - y)), y, z + .006 * smooth(ys[0], ys[-1], y)) for x, y in plan], profile, material))

    def fins(self, xs, tail, low=.150, high=.365, deep=.46, material="piano"):
        """Upright diffuser fins under the tail."""
        for x in xs:
            self.parts.append(slab([(tail + .09, high), (tail - .02, low + .09), (tail, low + .04), (tail + deep, low), (tail + deep, low + .05), (tail + deep * .55, high)], x - .004, x + .004, material, .002))

    def pipes(self, at, r=.045, flat=1.0, out=.03, y=None, material="exhaust"):
        """Exhaust tips: a rolled lip, then a bore deep enough to go dark."""
        for x, z in at:
            y0 = (self.rear.at(x)[1] if y is None else y) - out
            loop = lambda k, yy: [(x + math.cos(t) * k, yy, z + math.sin(t) * k * flat) for t in np.arange(22) * 2 * math.pi / 22]
            self.parts.append(nl.loft([loop(r, y0 + .30), loop(r, y0 + .008), loop(r - .003, y0), loop(r - .008, y0 + .002), loop(r - .010, y0 + .014)], material, caps=False))
            self.parts.append(face(nl.loft([loop(r - .010, y0 + .014), loop(r - .011, y0 + .16)], "steel_dark", caps=False), (x, y0, z)))
            self.parts.append(face(nl.mesh(loop(r - .011, y0 + .15), [tuple(range(22))], "trim"), (x, y0 - 2, z)))

    def wing(self, y, z, half, chord, foot, posts, plate=.16, droop=.0, attack=8, material="piano", ends="paint", swan=False, thick=.12, flap=False):
        """Aerofoil across the tail on two uprights with end plates."""
        a = math.radians(attack)
        foil = [(0, 0), (.03, .030), (.12, .052), (.30, .060), (.55, .048), (.80, .024), (1, .004), (.80, -.010), (.55, -.022), (.30, -.030), (.10, -.024), (.02, -.012)]
        foil = [(c, t * thick / .09) for c, t in foil]
        put = lambda c, t, k: (y + chord * .5 - chord * (c * math.cos(a) + t * math.sin(a) * .0) * k, z + chord * (t + c * math.sin(a)) * k)
        rings = [[(x, *put(c, t, 1 - .10 * (x / half) ** 4)) for c, t in foil] for x in np.linspace(0, half, 14)]
        rings = [[(px, py, pz - droop * (px / half) ** 2) for px, py, pz in r] for r in rings]
        self.parts.append(outward(nl.loft(rings, material)))
        if flap:
            top = [(c * .30 + .80, t * .5 + .085 + c * .06) for c, t in foil]
            self.parts.append(outward(nl.loft([[(x, *put(c, t, 1)) for c, t in top] for x in np.linspace(0, half, 6)], material)))
        lip = z - droop
        if plate:
            self.parts.append(slab(rounded([(y + chord * .56, lip - plate * .45), (y + chord * .60, lip + plate * .30), (y - chord * .50, lip + plate * .62), (y - chord * .62, lip + plate * .40), (y - chord * .52, lip - plate * .60)], .03, 4),
                                   half - .003, half + .011, ends, .003))
        if swan:
            outline = [(y + chord * .42, foot), (y + chord * .85, foot), (y + chord * .62, z + .06), (y + chord * .20, z + .115), (y - chord * .12, z + .10), (y - chord * .12, z + .05), (y + chord * .22, z + .06), (y + chord * .40, z - .02)]
        else:
            outline = [(y + chord * .55, foot), (y - chord * .05, foot), (y - chord * .20, z - .01), (y + chord * .28, z - .01)]
        self.parts.append(slab(outline, posts - .007, posts + .007, "steel_dark", .002))

    def plate(self, z=.558, proud=.020):
        """Rear plate. Lettering cannot be mirrored, so its face joins after the halves do."""
        y = float(self.at_tail(.10, z)[1])
        self.parts.append(nl.box((.305, .008, .152), (0, y - proud + .02, z), "plate", .003, 1))
        y -= proud - .02 + .0045
        self.whole.append(nl.panel([(-.150, y, z - .074), (.150, y, z - .074), (.150, y, z + .074), (-.150, y, z + .074)], "plate_own"))

    def wipers(self, base, tip):
        a, b = (self.at_top(*p) + np.array([0, .006, .010]) for p in (base, tip))
        self.parts.append(strip([a, a + (b - a) * .5 + np.array([0, 0, .006]), b], [(-.008, -.004), (.008, -.004), (.003, .006), (-.003, .006)], "trim"))

    def lamp(self, kind, at, size, facing):
        """Marker for the halo and road streak, on both sides."""
        x, y, z = at
        for k in (-1, 1) if x > .01 else (1,):
            name = {"turn": ("turn_l", "turn_r")[k > 0]}.get(kind, kind)
            self.lamps.append(nl.emit(name, (k * x, y, z), size, Vector((k * facing[0], facing[1], 0)).normalized()))

    # -- what shows through the glass

    def inside(self, eye, belt, roof, dash, floor=.30, seat="sport", wheel=True, bench=None, cage=False, shelf=None, single=False, hide="leather", half=.70):
        """Seats, dash, wheel and trim, low in detail: they are only ever seen through tinted glass."""
        ex, ey, ez = self.eye = Vector(eye)
        start = len(self.parts), len(self.whole)
        add = self.parts.append if not single else self.whole.append
        self.parts.append(face(nl.mesh([(0, -1.6, floor), (half + .06, -1.6, floor), (half + .06, dash + .3, floor), (0, dash + .3, floor)], [(0, 1, 2, 3)], "cabin"), (0, 0, 2)))
        sides = [(half + .05, belt - .02), (half + .02, belt - .05), (half, belt - .20), (half + .02, floor)]
        self.parts.append(face(grid([[(x, y, z) for x, z in sides] for y in np.linspace(dash + .16, ey - .75, 5)], "dash_soft"), (0, 0, .8)))
        top = [(dash + .34, belt - .05), (dash + .24, belt - .01), (dash + .06, belt), (dash, belt - .025), (dash - .01, belt - .09), (dash + .05, floor + .1)]
        self.parts.append(face(grid([[(x, y - .06 * (x / half) ** 3, z) for y, z in top] for x in np.linspace(0, half + .04, 7)], "dash"), (0, 0, 2)))
        xs = [ex] if single else [abs(ex)]
        for x in xs:
            hip, back = floor + .16, ey - .16
            lean = -.42
            width = .215 if seat != "bench" else .25
            wrap = {"sport": .062, "bucket": .085, "bench": .018}[seat]
            rows = []
            tall = ez + .02 - hip
            for t in np.linspace(0, 1, 10):
                w = width * (1 - .20 * smooth(.35, .8, t) - .32 * smooth(.78, .95, t))
                y0, z = back - .02 + lean * tall * t * .9, hip + .06 + tall * t
                rows.append([(x + w * u, y0 + wrap * abs(u) ** 2.4 * (1 - .7 * smooth(.7, .9, t)), z) for u in np.linspace(-1, 1, 9)])
            front = face(grid(rows, hide), (x, 3, 1))
            add(front)
            shell = [[(px + (px - x) * .06, py - .055 - .02 * (1 - abs((px - x) / width) ** 2), pz) for px, py, pz in r] for r in rows]
            add(face(grid(shell, "bolster" if seat != "bucket" else "piano"), (x, -3, 1)))
            rim = [*[(a, b) for a, b in zip([r[0] for r in rows], [r[0] for r in shell])], *[(a, b) for a, b in zip(rows[-1], shell[-1])], *[(a, b) for a, b in zip([r[-1] for r in rows][::-1], [r[-1] for r in shell][::-1])]]
            add(outward(nl.loft([[a for a, _ in rim], [b for _, b in rim]], "bolster" if seat != "bucket" else "piano", closed_ring=False, caps=False)))
            cushion = [[(x + (width + .02) * u, y, hip + .05 + .045 * abs(u) ** 2.2 + .05 * smooth(back + .1, back + .5, y)) for u in np.linspace(-1, 1, 7)] for y in np.linspace(back - .06, back + .46, 5)]
            add(face(grid(cushion, hide), (x, 0, 3)))
            add(face(grid([[(px, back + .46 + .02 * j, hip + .10 - .12 * j) for px, _, _ in cushion[-1]] for j in range(2)], "bolster"), (x, 3, .3)))
        if wheel:
            c, n = Vector((ex, ey + .40, ez - .34)), Vector((0, .93, -.37))
            u = Vector((0, .37, .93))
            loop = [c + Vector((1, 0, 0)) * .178 * math.cos(t) + u * .172 * math.sin(t) for t in np.arange(29) * 2 * math.pi / 28]
            self.whole.append(nl.tube(loop, .015, "leather", 8, caps=False))
            for a in (0, 180, 270):
                t = math.radians(a)
                self.whole.append(nl.tube([c, c + Vector((1, 0, 0)) * .172 * math.cos(t) + u * .168 * math.sin(t)], .016, "piano", 6))
            self.whole.append(nl.tube([c - n * .02, c + n * .30], .035, "dash", 8))
            self.whole.append(block((.30, .10, .085), (ex, dash + .03, belt + .012), "dash", .02))
        if bench:
            y, h = bench
            self.parts.append(face(grid([[(x, y - .30 * t, floor + .22 + (h - floor - .22) * t) for x in (0, .30, .33, half - .04)] for t in np.linspace(0, 1, 4)], hide), (0, 3, 1)))
            self.parts.append(face(grid([[(x, y + .42 * (1 - t), floor + .24 - .03 * t) for x in (0, half - .04)] for t in (0, 1)], hide), (0, 0, 3)))
        if shelf:
            y0, y1, z = shelf
            self.parts.append(face(nl.mesh([(0, y0, z), (half - .02, y0, z), (half - .10, y1, z + .01), (0, y1, z + .01)], [(0, 1, 2, 3)], "cabin"), (0, 0, 3)))
        if cage:
            r, y = .021, ey - .42
            foot, top = Vector((half - .06, y, floor)), Vector((half - .17, y - .02, roof - .045))
            for run in ([foot, Vector((half - .05, y, belt)), top, Vector((0, y - .02, roof - .035))], [top, Vector((half - .08, y - .70, belt - .05))],
                        [Vector((half - .06, y, belt - .1)), Vector((0, y - .01, roof - .25))]):
                self.parts.append(nl.tube(run, r, "steel", 8))

        self.inner = range(start[0], len(self.parts)), range(start[1], len(self.whole))

    # -- putting it together

    def finish(self, step=.075, perch=.27):
        """Join everything up. `perch` is how far over the foot of the glass the hood camera rides."""
        t = self.trim
        s = t.build("paint", *t.divisions(step))
        # What each triangle belongs to, for the cabin to choose from: 0 bodywork, 1 a loose part, 2 the simple interior.
        kinds = [0] * len(s.p)
        for i, ob in enumerate(self.parts):
            s.add(ob)
            kinds += [2 if i in self.inner[0] else 1] * (len(s.p) - len(kinds))
        m = s.mirrored()
        for k in ("p", "n", "m", "uv"):
            getattr(s, k).extend(getattr(m, k))
        kinds *= 2
        for i, ob in enumerate(self.whole):
            s.add(ob)
            kinds += [2 if i in self.inner[1] else 1] * (len(s.p) - len(kinds))
        self.skin, self.kinds = s, np.array(kinds)
        hubs = [nl.mark(f"wheel_{axle}{side}", (k * x, y, self.hub)) for axle, y, x in zip("fr", self.axles, self.hub_x) for side, k in (("l", -1), ("r", 1))]
        glass = Vector(self.panes[0][0])
        self.marks.append(nl.mark("bonnet", glass + Vector((0, .05, perch))))
        self.root = nl.asset(self.name, s.shade().object(f"{self.name}_LOD0"), nodes=[*hubs, *self.marks], emitters=self.lamps)
        return self
