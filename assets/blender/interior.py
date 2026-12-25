"""Cabin building tools: everything the driver sees, fitted to the glass, roof and hood of a finished body.

Heights and distances are given from the driver's eye, x from the middle of the car. At 62 degrees the frame
runs from 25 degrees above the horizon to 36 below it. The edge of the dash sits near -15, the rim of the
wheel near -17, and the instruments between -19 and -28, inside the wheel.
"""
import math

import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

import nl
from coach import Skin, dense, face, grid, lathe, outward, rounded, smooth, spline, strip
from fittings import block, slab

SHEET = (1024, 320)
SWEEP = -1.5


def level(yaw=0, pitch=0, roll=0):
    return Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Rotation(math.radians(pitch), 4, "X") @ Matrix.Rotation(math.radians(roll), 4, "Y")


def super_ring(w, h, p, n=28, a0=0, a1=360, low=1.0):
    """Points of a superellipse: p = 2 is round, larger is squarer. `low` flattens the lower half."""
    out = []
    for t in np.radians(np.linspace(a0, a1, n, endpoint=a1 - a0 < 360)):
        c, s = math.cos(t), math.sin(t)
        z = h * math.copysign(abs(s) ** (2 / p), s)
        out.append((w * math.copysign(abs(c) ** (2 / p), c), z * (low if z < 0 else 1)))
    return out


class Cabin:
    """`drop` lowers the cowl and everything ahead of it, so the road is not lost behind the hood.
    `lift` raises the header. `flank` is how far behind the glass a driver sees the fenders."""

    def __init__(self, car, eye=None, drop=.14, reach=.94, edge=15.0, wrap=(.05, .15), door=.05, lift=0.0, flank=0.0):
        self.car, self.e, self.drop, self.wrap, self.flank = car, Vector(eye or car.eye), drop, wrap, flank
        self.parts, self.nodes, self.glow = [], [], []
        glass = np.array(car.panes[0])
        i = int(np.argmax(glass[:, 0]))
        j = i + int(np.argmin(glass[i:, 1]))
        self.base, self.pillar, self.head = glass[:i + 1].copy(), glass[i:j + 1].copy(), glass[j:].copy()
        z0, z1 = self.pillar[0][2], self.pillar[-1][2]
        self.base[:, 2] -= drop
        up = np.clip((self.pillar[:, 2] - z0) / (z1 - z0), 0, 1)
        self.pillar[:, 2] += lift * up - drop * (1 - up)
        self.head[:, 2] += lift
        belt = car.sheet.at(car.trim.side([(self.e.y + .25, car.panes[1][:, 2].min() - .01)]))[0]
        self.half, self.belt = float(belt[0]) - door, float(belt[2]) - drop * .45
        self.crest = Vector((0, self.e.y + reach, self.e.z - reach * math.tan(math.radians(edge))))

    def add(self, *obs):
        self.parts += obs
        return obs[0]

    def at(self, x, dy, dz):
        """A point placed from the eye, x from the middle of the car."""
        return Vector((x, self.e.y + dy, self.e.z + dz))

    def bent(self, x, dy, dz, share=1.0):
        """A point given from the dash edge, carried round towards the doors with it."""
        k = abs(x) / self.half
        return Vector((x, self.crest.y + dy - share * (self.wrap[0] * k ** 2 + self.wrap[1] * k ** 3.4), self.crest.z + dz - .012 * k ** 2))

    def mount(self, x, dy, dz, pitch=0.0, roll=0.0):
        """Frame on the dash face, turned with it. Local -Y looks at the driver."""
        a, b = self.bent(x - .02, dy, dz), self.bent(x + .02, dy, dz)
        return Matrix.Translation(self.bent(x, dy, dz)) @ level(math.degrees(math.atan2(b.y - a.y, b.x - a.x)), pitch, roll)

    # -- the shell

    def sweep(self, profile, material, x0=None, x1=None, share=1.0, smoothed=True, n=52, towards=None):
        """Carry a (dy, dz) profile across the dash."""
        p = spline(profile, .012) if smoothed else np.array(profile, float)
        xs = np.linspace(-self.half - .015 if x0 is None else x0, self.half + .015 if x1 is None else x1, n)
        return self.add(face(grid([[self.bent(x, *q, share) for q in p] for x in xs], material), towards or (0, self.e.y, self.e.z + .5)))

    def shelf(self, material="dash", slit=True):
        """Top of the dash, from its edge up to the foot of the glass."""
        out = self.half + .015
        full = [*self.base, *[self.base[-1] + (self.pillar[min(4, len(self.pillar) - 1)] - self.base[-1]) * k for k in (.5, 1)], np.array((out + .03, self.crest.y - self.wrap[0] - self.wrap[1], self.base[-1][2]))]
        fx, fy, fz = np.array([p[0] for p in full]), np.array([p[1] for p in full]), np.array([p[2] for p in full])
        rows = []
        for x in np.linspace(-out, out, 52):
            a = self.bent(x, 0, 0)
            y = max(float(np.interp(abs(x), fx, fy)) + .015, a.y + .03)
            z = min(float(np.interp(abs(x), fx, fz)) - .006, max(a.z + .004, self.base[0][2] - .012))
            rows.append([(x, a.y + (y - a.y) * t, a.z + (z - a.z) * t + .006 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 7)])
        self.add(face(grid(rows, material), (0, 0, 5)))
        if slit:
            path = [self.bent(x, 0, 0) + Vector((0, .07, .008)) for x in np.linspace(-.60, .60, 34)]
            self.add(strip(path, [(-.010, -.003), (.010, -.003), (.010, .0012), (-.010, .0012)], "trim"))
            for x in np.linspace(-.59, .59, 48):
                self.add(nl.box((.0025, .018, .003), self.bent(x, 0, 0) + Vector((0, .07, .0086)), "steel_dark", 0))

    def frame(self, material="liner", visor=True, seam=True):
        """Pillars, header, rails and headliner on the inside of the car's own roof."""
        sheet, door = self.car.sheet, np.array(self.car.panes[1])
        ys = door[:, 1]

        def upper(y):
            """Top edge of the door glass at `y`: how far out and how high."""
            y = float(np.clip(y, ys.min() + .002, ys.max() - .002))
            cross = [a + (b - a) * (y - a[1]) / (b[1] - a[1]) for a, b in zip(door, np.roll(door, -1, 0)) if (a[1] - y) * (b[1] - y) < 0]
            return max(((float(q[0]), float(q[2])) for q in cross), key=lambda q: q[1])
        # Along the pillar the inner skin spans from the windshield to the door glass, then follows the roof rail back.
        run = [np.array(p) for p in self.pillar[::max(1, len(self.pillar) // 10)]] + [np.array(self.pillar[-1])]
        run.insert(0, run[0] + (run[0] - run[1]) * 1.2)
        end = run.pop()
        room = upper(end[1])
        for k in np.linspace(.10, .90, 6):
            x, z = upper(end[1] - k)
            run.append(np.array((end[0] + (x - room[0]) - .010 * k, end[1] - k, end[2] + (z - room[1]) + .010)))
        run = spline(run, .035)
        for _ in range(14):
            run[1:-1] = (run[:-2] + 2 * run[1:-1] + run[2:]) / 4
        rings, out = [], Vector((1, 0, 0))
        for i, a in enumerate(run):
            d = Vector(run[min(i + 1, len(run) - 1)] - run[max(i - 1, 0)]).normalized()
            wide = .062 + .012 * float(smooth(end[1] + .5, end[1], a[1]))
            # Carry the section along without letting it twist.
            out = (out - d * d.dot(out)).normalized()
            inn = out.cross(d)
            q = rounded([(-.014, -.012), (-.012, .012), (.012, .026), (wide - .014, .026), (wide + .006, .010), (wide + .006, -.014)], [.003, .012, .012, .014, .012, .003], 3)
            rings.append([Vector(a) + out * u + inn * v for u, v in q])
        for k in (-1, 1):
            self.add(outward(nl.loft([[Vector((k * v.x, v.y, v.z)) for v in r] for r in rings], material)))
            if seam:
                line = [Vector((k * r[7].x, r[7].y, r[7].z)) for r in rings]
                self.add(strip(line, [(-.0011, -.0011), (.0011, -.0011), (.0011, .0011), (-.0011, .0011)], "trim"))
        # Header along the top edge of the glass, then the lining under the roof skin.
        edge = np.array(self.head[::-1])
        half = [*edge, edge[-1] + (.03, 0, -.004)]
        rows = []
        for p in [np.array(q) * (-1, 1, 1) for q in half[:0:-1]] + [np.array(q) for q in half]:
            hit = sheet.cast((abs(float(p[0])) * .96, float(p[1]) - .34, 3), (0, 0, -1))
            back = sheet.at(hit)[0][2] - .040
            rows.append([p + (0, dy, dz) for dy, dz in ((.022, .014), (.006, -.004), (-.010, -.011), (-.034, -.012), (-.060, -.008))] + [np.array((p[0], p[1] - .12, (p[2] + back) / 2 - .004)), np.array((p[0], p[1] - .34, back)), np.array((p[0], p[1] - .80, back - .01))])
        self.add(face(grid(rows, material), (0, self.e.y, .3)))
        if visor:
            for k in (-1, 1):
                c = Vector((k * .335, float(np.interp(.335, edge[:, 0], edge[:, 1])) - .090, float(np.interp(.335, edge[:, 0], edge[:, 2])) - .012))
                w = min(.17, edge[-1][0] - .31)
                self.add(block((2 * w, .130, .010), c, material, .004, level(0, 4)))
                self.add(nl.box((.05, .022, .002), c + Vector((k * .05, -.03, -.0070)), "piano", .0008, 1))

    def mirror(self, at, size=(.118, .027), style="oval", yaw=-20, pitch=4, stem=True, case="piano"):
        """Rear-view mirror hung from the header, or a camera screen."""
        w, h = size
        m = Matrix.Translation(at) @ level(yaw, pitch)
        r = {"oval": .022, "square": .008, "screen": .006}[style]
        k = 1.05 if style != "square" else 1
        out = rounded([(-w, -h), (w, -h), (w * k, h), (-w * k, h)], r, 5)
        self.add(outward(nl.loft([[m @ Vector((x * q, y, z * q)) for x, z in out] for y, q in ((0, .985), (.004, 1), (.016, .97), (.028, .74))], case)))
        lens = nl.mesh([m @ Vector((x * .965, -.0008, z * .90)) for x, z in out], [tuple(range(len(out)))], "mirror")
        layer = lens.data.uv_layers.new(name="UVMap")
        for li, vi in enumerate(lens.data.polygons[0].vertices):
            layer.data[li].uv = (out[vi][0] / (2 * w), out[vi][1] / (2 * h))
        self.add(face(lens, m @ Vector((0, -2, 0))))
        if stem:
            self.add(nl.tube([m @ Vector((0, .020, .004)), m @ Vector((0, .045, .035)), m @ Vector((0, .075, .085))], [.007, .009, .014], "trim", 10))
            self.add(block((.030, .006, .010), m @ Vector((0, -.001, -h - .008)), "trim", .002, level(yaw)))
        return m

    def door(self, card="dash_soft", inlay="piano", top="dash", pull="handle", vent=True, low=.42, foot=True):
        """Door top, card, armrest and handle on both sides."""
        h, z0 = self.half, self.belt
        far, near = self.crest.y - .01, self.e.y - .55
        prof = [(h + .105, z0 - .030), (h + .095, z0 - .004), (h + .070, z0 + .006), (h + .040, z0 + .004), (h + .020, z0 - .010), (h + .012, z0 - .036), (h + .008, z0 - .070),
                (h, z0 - .110), (h - .010, z0 - .155), (h - .052, z0 - .185), (h - .062, z0 - .205), (h - .050, z0 - .235), (h - .006, z0 - .262), (h + .004, z0 - .330), (h + .004, z0 - low - .1)]
        ys = np.linspace(far, near, 26)
        flat = lambda y: 1 - .75 * float(smooth(.02, .30, y - (far - .30)))
        cut = 7
        for k in (-1, 1):
            for lo, hi, m in ((0, cut, top), (cut, len(prof) - 1, card)):
                p = spline(prof[lo:hi + 1], .014)
                self.add(face(grid([[(k * (h + (x - h) * flat(y) if x < h else x), y, z) for x, z in p] for y in ys], m), (0, self.e.y, self.e.z)))
            # An inlay runs along under the door top, with the pull and window switches below it.
            self.add(strip([(k * (h + .0065), y, z0 - .066) for y in np.linspace(far - .16, near, 14)], [(-.003, -.011), (.003, -.011), (.003, .011), (-.003, .011)], inlay))
            y = self.e.y + .30
            if pull == "handle":
                self.add(nl.tube([(k * (h + .004), y + .075, z0 - .125), (k * (h - .030), y + .060, z0 - .122), (k * (h - .034), y, z0 - .120), (k * (h - .030), y - .060, z0 - .122), (k * (h + .004), y - .075, z0 - .125)], .0075, "rim", 10))
            elif pull == "strap":
                self.add(strip([(k * (h - .004 - .03 * math.sin(math.pi * t)), y + .10 - .20 * t, z0 - .150 - .012 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 10)], [(-.0015, -.012), (.0015, -.012), (.0015, .012), (-.0015, .012)], "stitch"))
            elif pull == "crank":
                c = Vector((k * (h - .006), y - .06, z0 - .225))
                self.add(face(lathe_at([(0, .020), (-.010, .018), (-.012, .0001)], "chrome", c, (k, 0, 0)), (0, c.y, c.z)))
                self.add(nl.tube([c - Vector((k * .010, 0, 0)), c + Vector((-k * .016, .040, .050))], .005, "chrome", 8), nl.tube([c + Vector((-k * .014, .040, .050)), c + Vector((-k * .044, .040, .050))], .008, "piano", 10))
            for j in range(3):
                self.add(nl.box((.016, .026, .006), (k * (h - .040), self.e.y + .12 - .036 * j, z0 - .184), "piano", .002, 1))
            if vent:
                c = Vector((k * (h + .012), far - .30, z0 - .150))
                for r in (.052, .042, .031, .020):
                    self.add(lathe_at([(-.001, r), (-.003, r - .002), (-.001, r - .004)], "steel_dark", c + Vector((-k * .004, 0, 0)), (k, 0, 0)))
            if not foot:
                continue
            # The panel at the foot of the pillar.
            a, b = Vector(self.pillar[0]), Vector(self.pillar[min(3, len(self.pillar) - 1)])
            tri = [(a.x + .02, a.y + .06, z0 - .02), (a.x + .012, a.y + .02, a.z + .02), (b.x + .035, b.y, b.z + .015), (h + .055, b.y - .12, z0 + .002), (h + .035, a.y - .05, z0 - .02)]
            self.add(face(nl.mesh([(k * x, y, z) for x, y, z in tri], [tuple(range(5))], "trim"), (0, self.e.y, self.e.z)))

    # -- the car beyond the glass

    def outside(self, shift=.45):
        """Hood, cowl, scoops and door mirrors: the parts of the finished body the driver can see, and nothing else."""
        skin = self.car.skin
        p = np.array(skin.p, float)
        mid = p.mean(1)
        front = mid[:, 1] > np.interp(np.abs(mid[:, 0]), self.base[:, 0], self.base[:, 1]) + .004
        mats = np.array(skin.m)
        lens = mats == "mirror"
        # Mirrors keep their place on the lowered door.
        lo, hi = p[lens & (mid[:, 0] > 0)].reshape(-1, 3).min(0), p[lens & (mid[:, 0] > 0)].reshape(-1, 3).max(0)
        near = np.stack([np.abs(mid[:, 0]), mid[:, 1], mid[:, 2]], 1)
        pods = (self.car.kinds == 1) & ((near > lo - (.15, .04, .17)) & (near < hi + (.05, .17, .05))).all(1)
        front |= (near[:, 0] > self.base[-1][0] + .02) & (mid[:, 1] > self.base[-1][1] - self.flank)
        keep = front & (self.car.kinds < 2) & (mats != "glass") & (mid[:, 2] > .30) & ~pods
        soup = p[(mats != "glass") & (self.car.kinds < 2)]
        tree = BVHTree.FromPolygons(soup.reshape(-1, 3).tolist(), np.arange(len(soup) * 3).reshape(-1, 3).tolist(), all_triangles=True)
        eyes = [self.e + Vector((0, 0, self.drop)) + Vector(v) for v in ((0, 0, 0), (-.10, 0, .06), (.12, 0, .06), (0, 0, -.04), (0, .05, .12))]
        seen = np.zeros(len(p), bool)
        for i in np.nonzero(keep)[0]:
            c = Vector(mid[i])
            for e in eyes:
                d = c - e
                hit = tree.ray_cast(e, d.normalized(), d.length + .05)
                if hit[3] is not None and hit[3] > d.length - .012:
                    seen[i] = True
                    break
        # Take in the neighbours too, so no edge is left ragged.
        _, joint = np.unique(np.round(p.reshape(-1, 3), 4), axis=0, return_inverse=True)
        joint = joint.reshape(-1, 3)
        for _ in range(2):
            touched = np.zeros(joint.max() + 1, bool)
            touched[joint[seen].ravel()] = True
            seen |= keep & touched[joint].any(1)
        for i in np.nonzero(seen | pods | lens)[0]:
            low = self.drop * (1 if seen[i] else shift)
            self.own.tri([q - np.array((0, 0, low)) for q in skin.p[i]], skin.n[i], skin.m[i], skin.uv[i])
        # A dark tray closes the gap between the hood and the dash.
        rows = []
        full = [np.array(q) * (-1, 1, 1) for q in self.base[:0:-1]] + [np.array(q) for q in self.base]
        for q in full:
            rows.append([(q[0], q[1] + dy, q[2] + dz) for dy, dz in ((.0, -.012), (.03, -.018), (.06, -.040), (.08, -.30))])
        self.add(face(grid(rows, "trim"), (0, self.base[0][1], 5)))
        return int((seen | pods | lens).sum())

    def wipers(self, left, right=None):
        """Blades parked along the foot of the glass: (x of the pivot, length). They lie in the plane the rain is drawn on.

        The engine moves two. A car with one wiper gets a second too small to see, buried in the cowl.
        """
        (y0, z0), (y1, z1) = self.base[0][1:], self.head[-1][1:]
        up = Vector((0, y1 - y0, z1 - z0)).normalized()
        normal = up.cross(Vector((1, 0, 0)))
        rot = Matrix((Vector((1, 0, 0)), normal.cross(Vector((1, 0, 0))), normal)).transposed()
        wl, wh = self.base[-1][0] * 1.06, self.pillar[-1][0] * 1.06
        self.nodes += [nl.mark("glass_bl", (-wl, y0, z0)), nl.mark("glass_br", (wl, y0, z0)), nl.mark("glass_tl", (-wh, y1, z1)), nl.mark("glass_tr", (wh, y1, z1))]
        for name, (x, length) in (("wiper_l", left), ("wiper_r", right or (0, 0))):
            if not length:
                ob = nl.box((1e-4, 1e-4, 1e-4), (0, 0, 0), "trim", 0)
                ob.name = name
                ob.location, ob["sweep"] = (0, y0 - .05, z0 - .08), SWEEP
                self.nodes.append(ob)
                continue
            s = Skin()
            s.add(outward(nl.loft([[(r * math.cos(t), r * math.sin(t), z) for t in np.arange(16) * 2 * math.pi / 16] for r, z in ((.017, -.004), (.017, .016), (.014, .021), (.004, .022))], "trim")))
            arm = [(0, .015, .013), (.06, .021, .0115), (length * .30, .026, .0085), (length * .56, .025, .0060), (length * .60, .020, .0055)]
            s.add(outward(nl.loft([[(px, -.004 + y * w, z + dz) for y, dz in ((-1, -.003), (1, -.003), (.7, .004), (-.7, .004))] for px, z, w in arm], "trim")))
            a, b = length * .06, length
            body = [(a, .3), (a + (b - a) * .06, .9), (a + (b - a) * .3, 1), (a + (b - a) * .5, 1.1), (a + (b - a) * .7, 1), (b - (b - a) * .06, .9), (b, .3)]
            s.add(outward(nl.loft([[(px, -.004 + y, .009 + dz * k) for y, dz in ((-.0075, -.002), (-.003, .009), (.002, .010), (.0075, -.002))] for px, k in body], "trim")))
            s.add(outward(nl.loft([[(px, -.004 + y, z) for y, z in ((-.002, .008), (.002, .008), (.0008, .0006), (-.0008, .0006))] for px in np.linspace(a, b, 5)], "rubber")))
            ob = s.shade(.02, 8).object(name)
            ob.matrix_world = Matrix.Translation(Vector((x, y0, z0)) + up * .018 + normal * .003) @ rot.to_4x4()
            ob["sweep"] = SWEEP
            self.nodes.append(ob)

    # -- instruments

    def hood(self, w, h, face_at, lip_at, material="dash_soft", p=3.2, x=None, low=.55, thick=.016, brow=.012, tilt=0.0):
        """Shroud over an instrument cluster: `face_at` and `lip_at` are (dy, dz) of its middle at the back and at the front."""
        x = self.e.x if x is None else x
        (y0, z0), (y1, z1) = face_at, lip_at
        ring = lambda dy, dz, grow, push=0: [self.at(x + a, dy + push * max(0, b / h), dz + b) for a, b in super_ring(w + grow, h + grow, p, 40, low=low)]
        self.add(outward(nl.loft([ring(y0 + .06, z0 - .01, thick * .4), ring((y0 + y1) / 2 + .02, (z0 + z1) / 2, thick), ring(y1 + .012, z1, thick, -brow), ring(y1, z1, thick * .8, -brow), ring(y1 - .003, z1, thick * .35, -brow), ring(y1, z1, 0, -brow)],
                                 material, caps=False)))
        inner = nl.loft([ring(y1, z1, 0, -brow), ring(y0, z0, -.004)], "trim", caps=False)
        self.add(face(inner, self.at(x, (y0 + y1) / 2, (z0 + z1) / 2)))

    def panel(self, name, m, size, rect, frame=.007, depth=.012, case="piano", radius=.012):
        """Glass-faced display. `rect` is the part of its sheet it shows, in pixels: left, top, right, bottom."""
        w, h = size[0] / 2, size[1] / 2
        if case:
            out = rounded([(-w - frame, -h - frame), (w + frame, -h - frame), (w + frame, h + frame), (-w - frame, h + frame)], radius, 5)
            b = .0025
            self.add(outward(nl.loft([[m @ Vector((x * k, y, z * q)) for x, z in out] for y, k, q in ((.0004, 1 - b / w, 1 - b / h), (b, 1, 1), (depth, 1, 1), (depth + .008, .90, .86))], case)))
        l, t, r, b = rect
        v = lambda y: 1 - y / SHEET[1]
        ob = nl.mesh([m @ Vector(q) for q in ((-w, -.0008, -h), (w, -.0008, -h), (w, -.0008, h), (-w, -.0008, h))], [(0, 1, 2, 3)], name, [(l / SHEET[0], v(b)), (r / SHEET[0], v(b)), (r / SHEET[0], v(t)), (l / SHEET[0], v(t))])
        self.add(ob)
        return m

    def dial(self, m, r, centre, across, bezel="chrome", deep=.012, name="screen_cluster", cowl=0.0):
        """Round gauge: a disc of the cluster sheet at the bottom of a turned bezel."""
        n = 40
        ring = [(math.cos(t), math.sin(t)) for t in np.arange(n) * 2 * math.pi / n]
        uv = lambda c, s: ((centre[0] + c * across) / SHEET[0], 1 - (centre[1] - s * across) / SHEET[1])
        ob = nl.mesh([m @ Vector((c * r, 0, s * r)) for c, s in ring], [tuple(range(n))], name, [uv(c, s) for c, s in ring])
        self.add(face(ob, m @ Vector((0, -1, 0))))
        lip = -deep - cowl
        rows = [(0, r), (lip, r + .0005), (lip - .003, r + .002), (lip - .003, r + .006), (lip + .002, r + .009), (deep * .6, r + .010)]
        for a, b, mat in ((0, 2, "trim"), (1, 5, bezel)):
            self.add(outward(nl.loft([[m @ Vector((c * q, y, s * q)) for c, s in ring] for y, q in rows[a:b + 1]], mat, caps=False)))

    # -- switchgear. Every fitting is built facing -Y and placed by a matrix.

    def vent(self, m, w, h, slats=5, frame="piano", vane="steel_dark", radius=.008, upright=0):
        out = rounded([(-w, -h), (w, -h), (w, h), (-w, h)], radius, 4)
        self.add(outward(nl.loft([[m @ Vector((x * k, y, z * q)) for x, z in out] for y, k, q in ((.012, 1, 1), (-.003, 1, 1), (-.005, 1 - .003 / w, 1 - .003 / h), (-.003, 1 - .006 / w, 1 - .006 / h), (.020, 1 - .008 / w, 1 - .008 / h))], frame, caps=False)))
        self.add(face(nl.mesh([m @ Vector((x * .95, .018, z * .95)) for x, z in out], [tuple(range(len(out)))], "trim"), m @ Vector((0, -1, 0))))
        for z in np.linspace(-h, h, slats + 2)[1:-1]:
            self.add(block((2 * w - .008, .020, .0022), m @ Vector((0, .008, z)), vane, 0, m.to_quaternion().to_matrix().to_4x4() @ level(0, -14)))
        for x in np.linspace(-w, w, upright + 2)[1:-1]:
            self.add(block((.0022, .018, 2 * h - .008), m @ Vector((x, .014, 0)), vane, 0, m.to_quaternion().to_matrix().to_4x4()))
        self.add(block((.010, .008, .012), m @ Vector((0, -.003, 0)), frame, .002, m.to_quaternion().to_matrix().to_4x4()))

    def eyeball(self, m, r, ring="chrome", vanes=4):
        """Round vent."""
        self.add(self.turned([(.012, r + .010), (-.004, r + .010), (-.008, r + .006), (-.008, r + .002), (-.002, r - .001), (.016, r - .004)], ring, m, 32))
        self.add(face(self.turned([(.015, r), (.015, .0001)], "trim", m, 24), m @ Vector((0, -1, 0))))
        turn = m.to_quaternion().to_matrix().to_4x4()
        for z in np.linspace(-r, r, vanes + 2)[1:-1]:
            half = math.sqrt(max(0, (r - .003) ** 2 - z * z))
            self.add(block((2 * half, .018, .0022), m @ Vector((0, .006, z)), "steel_dark", 0, turn @ level(0, -12)))
        self.add(self.turned([(-.004, .0001), (-.004, .006), (.006, .007)], "piano", m, 14))

    def turned(self, profile, material, m, segs=24, ridges=0):
        """Lathe about the local Y axis from (y, r) points."""
        ring = lambda y, r: [m @ Vector((math.cos(t) * r * (1 + (.05 if ridges and i % 2 else 0)), y, math.sin(t) * r * (1 + (.05 if ridges and i % 2 else 0)))) for i, t in enumerate(np.arange(ridges * 2 or segs) * 2 * math.pi / (ridges * 2 or segs))]
        return outward(nl.loft([ring(y, r) for y, r in profile], material, caps=False))

    def knob(self, m, r=.012, tall=.016, material="piano", cap="rim", mark=True):
        self.add(self.turned([(.002, r * 1.12), (-.002, r * 1.12), (-.003, r), (-tall, r * .92)], material, m, ridges=14))
        self.add(self.turned([(-tall, r * .92), (-tall - .0012, r * .84), (-tall - .0012, .0001)], cap, m, 20))
        if mark:
            self.add(block((.0018, .001, r * .6), m @ Vector((0, -tall - .0016, r * .45)), "stitch", 0, m.to_quaternion().to_matrix().to_4x4()))

    def toggle(self, m, up=True, guard=False):
        """Metal bat switch in a threaded collar."""
        self.add(self.turned([(.001, .0085), (-.004, .0085), (-.005, .006), (-.007, .0045)], "steel", m, 12))
        a = -1 if not up else 1
        self.add(nl.tube([m @ Vector((0, -.004, 0)), m @ Vector((0, -.014, a * .008)), m @ Vector((0, -.022, a * .014))], [.0022, .0030, .0040], "chrome", 10))
        if guard:
            for x in (-.012, .012):
                self.add(nl.tube([m @ Vector((x, .001, -.012)), m @ Vector((x, -.018, -.008)), m @ Vector((x, -.018, .008)), m @ Vector((x, .001, .012))], .0016, "caliper", 6))

    def rocker(self, m, w=.022, h=.013, material="piano", lit=None):
        turn = m.to_quaternion().to_matrix().to_4x4()
        self.add(block((w + .004, .004, h + .004), m @ Vector((0, .001, 0)), "trim", .001, turn))
        self.add(block((w, .008, h), m @ Vector((0, -.003, 0)), material, .0018, turn @ level(0, 7)))
        if lit:
            self.add(block((w * .34, .001, .0016), m @ Vector((0, -.0078, h * .16)), lit, 0, turn @ level(0, 7)))

    def stitch(self, path, step=.0125, material="stitch", up=(0, 0, 1)):
        """Contrast thread along a seam."""
        p = spline([tuple(q) for q in path], .006)
        run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
        pos = lambda s: np.array([np.interp(s, run, p[:, i]) for i in range(3)])
        for s in np.arange(step, run[-1] - step, step):
            a, b = pos(s), pos(s + step * .66)
            d = (b - a) / np.linalg.norm(b - a)
            side = np.cross(d, up)
            side = side / np.linalg.norm(side) * .0011
            lift = np.array(up) * .0014
            self.add(face(nl.mesh([a - side, b - side, b + side, a + side, a + d * .0012 + lift, b - d * .0012 + lift], [(0, 1, 5, 4), (3, 4, 5, 2), (0, 4, 3), (1, 2, 5)], material), (a + b) / 2 + np.array(up)))

    def light(self, path, thick=.0022, bright=1.0):
        """Ambient strip. What it throws on the cabin around it is baked with the rest of the shading."""
        path = spline([tuple(p) for p in path], .03)
        self.add(strip(path, [(-thick, -thick), (thick, -thick), (thick, thick), (-thick, thick)], "ambient_strip"))
        self.glow.append((path, bright))

    def dash_light(self, dy, dz, x0=None, x1=None):
        """One line across the dash, and one along each door under its inlay."""
        out = self.half - .010
        self.light([self.bent(x, dy, dz) for x in np.linspace(-out if x0 is None else x0, out if x1 is None else x1, 46)])
        for k in (-1, 1):
            self.light([(k * (self.half + .0045), y, self.belt - .0815) for y in np.linspace(self.crest.y - .18, self.e.y - .5, 14)])

    # -- the wheel, on a node of its own

    def wheel(self, build, at=(.56, -.345), tilt=22, column=True):
        """`build(skin)` models the wheel round the origin, facing -Y."""
        s = Skin()
        build(s)
        ob = s.shade(.07, 20).object("steering")
        c = self.at(self.e.x, *at)
        ob.matrix_world = Matrix.Translation(c) @ level(0, -tilt)
        self.nodes.append(ob)
        self.hub = ob.matrix_world.copy()
        if column:
            m = self.hub
            ring = lambda y, w, h: [m @ Vector((x, y, z)) for x, z in super_ring(w, h, 3, 20)]
            self.add(outward(nl.loft([ring(.035, .040, .034), ring(.045, .050, .042), ring(.12, .060, .050), ring(.42, .078, .070)], "dash")))
            for k in (-1, 1):
                self.add(nl.tube([m @ Vector((k * .045, .085, .006)), m @ Vector((k * .100, .070, .014)), m @ Vector((k * .175, .050, .022))], [.0055, .0062, .0080], "piano", 10))
                self.add(nl.tube([m @ Vector((k * .150, .0555, .0195)), m @ Vector((k * .164, .0525, .0208))], [.0088, .0088], "steel_dark", 10))

    # -- down the middle

    def console(self, top, w=(.135, .120), material="dash", inlay="piano", floor=.62):
        """Tunnel between the seats. `top` lists (dy, dz) along it."""
        p = spline(top, .05)
        rows = [[self.at(x, y, z + dz) for x, dz in ((-w[0] - .006, -.24), (-w[0], -.016), (-w[1], 0), (-.05, .002), (.05, .002), (w[1], 0), (w[0], -.016), (w[0] + .006, -.24))] for y, z in p]
        self.add(face(grid(rows, material), self.at(0, 0, 1)))
        if inlay:
            self.add(face(grid([[self.at(x, y, z + .0045) for x in (-w[1] + .022, w[1] - .022)] for y, z in p[1:-1]], inlay), self.at(0, 0, 1)))
        side = self.half + .16
        self.add(nl.mesh([self.at(-side, -.8, -floor), self.at(side, -.8, -floor), self.at(side, 1.35, -floor), self.at(-side, 1.35, -floor)], [(0, 1, 2, 3)], "cabin"))
        self.run = p

    def on_console(self, x, dy, lift=.005):
        """Frame lying on the console, -Y up out of it."""
        z = float(np.interp(dy, self.run[::-1, 0] if self.run[0, 0] > self.run[-1, 0] else self.run[:, 0], self.run[::-1, 1] if self.run[0, 0] > self.run[-1, 0] else self.run[:, 1]))
        ahead = float(np.interp(dy + .02, self.run[::-1, 0] if self.run[0, 0] > self.run[-1, 0] else self.run[:, 0], self.run[::-1, 1] if self.run[0, 0] > self.run[-1, 0] else self.run[:, 1]))
        return Matrix.Translation(self.at(x, dy, z + lift)) @ level(0, -90 + math.degrees(math.atan2(ahead - z, .02)))

    def stick(self, x, dy, tall=.15, knob="ball", boot="leather", lean=(-.02, -.03), plate=None):
        """Manual shifter: gaiter, chromed lever and one of several knobs."""
        m = self.on_console(x, dy)
        top = Vector((lean[0], -tall, -lean[1]))
        if boot:
            rings = []
            for k in np.linspace(0, 1, 9):
                r = .046 * (1 - k) ** .8 + .010 + .0035 * math.sin(k * 22)
                rings.append([m @ (top * (k * .62) + Vector((a, 0, b))) for a, b in super_ring(r, r * 1.05, 3.2 - k, 20)])
            self.add(outward(nl.loft(rings, boot, caps=False)))
            self.add(outward(nl.loft([[m @ Vector((a, y, b)) for a, b in super_ring(r, r * 1.05, 3.2, 24)] for y, r in ((.002, .062), (-.004, .062), (-.006, .058), (-.003, .053))], plate or "rim", caps=False)))
        self.add(nl.tube([m @ (top * .10), m @ (top * .97)], .0055, "chrome", 12))
        tip = m @ top
        if knob == "ball":
            r = .0235
            self.add(outward(nl.loft([[tip + Vector((r * math.cos(t) * math.cos(a), r * math.cos(t) * math.sin(a), r * math.sin(t))) for a in np.arange(22) * 2 * math.pi / 22] for t in np.radians(np.linspace(-80, 88, 12))], "piano")))
            self.add(outward(nl.loft([[tip + Vector((q * math.cos(a), q * math.sin(a), z)) for a in np.arange(18) * 2 * math.pi / 18] for z, q in ((r * .93, r * .42), (r * 1.01, r * .36), (r * 1.01, .0001))], "rim", caps=False)))
        elif knob == "pistol":
            path = [tip + Vector(v) for v in ((0, .002, -.022), (0, -.004, 0), (0, -.016, .020), (0, -.038, .032), (0, -.062, .034))]
            self.add(strip(path, [(a, b) for a, b in super_ring(.012, .017, 2.6, 16)], "wood", up=(0, .7, .7), scale=[.7, .95, 1, 1.05, .8]))
            self.add(block((.020, .010, .006), tip + Vector((0, -.066, .034)), "chrome", .002))
        else:
            self.add(outward(nl.loft([[tip + Vector((a * k, b * k, z)) for a, b in super_ring(.019, .024, 3, 22)] for z, k in ((-.030, .60), (-.018, .82), (0, 1), (.018, 1), (.026, .86), (.028, .5))], "leather" if knob == "grip" else "rim")))
            self.add(outward(nl.loft([[tip + Vector((a * k, b * k, z)) for a, b in super_ring(.013, .017, 3, 18)] for z, k in ((.027, 1), (.0295, .9), (.0295, .01))], "stitch" if knob == "grip" else "piano", caps=False)))
        return m

    def handbrake(self, x, dy, material="leather"):
        m = self.on_console(x, dy)
        a, b = m @ Vector((0, 0, 0)), m @ Vector((0, -.055, -.22))
        self.add(nl.tube([a, a + (b - a) * .4], .009, "trim", 10), nl.tube([a + (b - a) * .36, a + (b - a) * .5, b], [.011, .0145, .0135], material, 14), nl.tube([b, b + (b - a) * .05], .0065, "chrome", 10))

    # -- finishing

    def finish(self):
        s = Skin()
        self.own = s
        n = self.outside()
        for ob in self.parts:
            s.add(ob, 40)
        s.shade(glow=self.glow)
        marks = [nl.mark("eye", self.e), nl.mark("dials", self.at(self.e.x, .78, -.24))]
        name = f"{self.car.name}_cabin"
        print(f"{name}: {n} body triangles in view")
        return nl.asset(name, s.object(f"{name}_LOD0"), nodes=[*self.nodes, *marks])


def lathe_at(profile, material, at, axis, segs=24):
    ob = lathe(profile, material, segs)
    ob.matrix_world = Matrix.Translation(Vector(at)) @ Vector(axis).to_track_quat("X", "Z").to_matrix().to_4x4()
    return nl.apply(ob)


# ---------------------------------------------------------------- steering wheels

def rim(s, path, thick=.0150, deep=.0170, grips=(27,), swell=(.0035, .0045), material="grip", spread=13, bands=None):
    """Rim swept round a closed (x, z) path, thicker where the thumbs sit. `bands` recolours part of it by angle."""
    p = np.array(path)
    n = len(p)
    rings, names = [], []
    for i in range(n):
        c = np.array([p[i][0], 0, p[i][1]])
        d = p[(i + 1) % n] - p[i - 1]
        d /= np.linalg.norm(d)
        o = np.array([d[1], 0, -d[0]])
        a = math.degrees(math.atan2(p[i][1], abs(p[i][0])))
        g = max([math.exp(-((a - q) / spread) ** 2) for q in grips], default=0)
        t, y = thick + swell[0] * g, deep + swell[1] * g
        rings.append([tuple(c + o * (math.cos(v) * t - .004 * g) + np.array([0, 1, 0]) * (math.sin(v) * y - .003 * g)) for v in np.arange(14) * 2 * math.pi / 14])
        full = math.degrees(math.atan2(p[i][1], p[i][0])) % 360
        names.append(next((m for lo, hi, m in bands or () if lo <= full <= hi), material))
    rings.append(rings[0])
    ob = outward(nl.loft(rings, material, caps=False))
    for m in dict.fromkeys(names):
        if m != material:
            ob.data.materials.append(nl.mat(m))
    slots = [m.name for m in ob.data.materials]
    for f in ob.data.polygons:
        f.material_index = slots.index(names[min(f.index // 14, n - 1)])
    s.add(ob, 60)


def circle(r, n=72, flat=None, p=2.0, squash=1.0):
    """Closed wheel outline: round, squared off by `p`, or flattened below `flat`."""
    out = np.array(super_ring(r, r * squash, p, n))
    if flat is not None:
        out[:, 1] = np.where(out[:, 1] < -flat, -flat - (-flat - out[:, 1]) * .28, out[:, 1])
    return out


def plate(s, outline, y0, y1, material, bev=.0015):
    """Flat part cut from an (x, z) outline, `y0` nearest the driver."""
    n = len(outline)
    ob = outward(nl.mesh([(x, y, z) for y in (y0, y1) for x, z in outline], [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], material))
    s.add(nl.bevel(ob, bev, 1) if bev else ob, 34)


def arm(s, pts, material, sides=(-1, 1)):
    """Moulded spoke through (x, y, z, half height) stations, on one or both sides."""
    for k in sides:
        s.add(outward(nl.loft([[(k * x, y + dy, z + dz * h) for dy, dz in ((-.006, -1), (-.009, -.55), (-.009, .55), (-.006, 1), (.006, .8), (.006, -.8))] for x, y, z, h in pts], material)), 34)


def pad(s, outline, material="grip", y=-.030, soft=((-.030, .60), (-.029, .84), (-.022, .96), (-.010, 1), (.030, .92))):
    s.add(outward(nl.loft([[(x * k, yy + y + .030, z * k) for x, z in outline] for yy, k in soft], material)), 34)


def disc(s, r, y, material, at=(0, 0), tall=.004, segs=26):
    s.add(outward(nl.loft([[(at[0] + q * math.cos(t), yy, at[1] + q * math.sin(t)) for t in np.arange(segs) * 2 * math.pi / segs] for yy, q in ((y + tall, r), (y, r), (y - .0015, r * .93), (y - .0015, .0001))], material, caps=False)), 34)


def paddles(s, wide=.040, material="steel_dark"):
    for k in (-1, 1):
        s.add(outward(nl.loft([[(k * x, .030 + dy, z + dz) for dy, dz in ((-.002, -h), (.002, -h), (.002, h), (-.002, h))] for x, z, h in ((.085, .020, .018), (.130, .034, wide * .8), (.160, .048, wide))], material)), 34)
