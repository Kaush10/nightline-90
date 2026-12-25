"""The seven cabins. Each belongs to its car: its period, its instruments, its wheel, and its own hood through the glass."""
import math
import os
import sys

import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl
from bodies import CARS
from coach import dense, face, outward, rounded, spline, strip
from fittings import block, slab
from interior import Cabin, arm, circle, disc, level, pad, paddles, plate, rim, super_ring

# Places on the instrument sheet. Dials are (centre, radius); screens are left, top, right, bottom.
SPEED, REVS = (170, 160), (500, 160)
SMALL = [(740, 84), (900, 84), (740, 236), (900, 236)]
WHOLE = (0, 0, 1024, 320)
MAP, STATION = (24, 20, 470, 300), (466, 34, 980, 306)


def on(m, x, z, y=0.0, turn=None):
    return m @ Matrix.Translation((x, y, z)) @ (turn or Matrix.Identity(4))


def mirrored(fn):
    for k in (-1, 1):
        fn(k)


def housing(c, m, w, h, depth, material="dash", radius=.02, lip=None):
    """Slab with a rounded face for instruments or switches to sit in."""
    out = rounded([(-w, -h), (w, -h), (w, h), (-w, h)], radius, 5)
    ring = lambda y, k: [m @ Vector((x * (1 - k / w), y, z * (1 - k / h))) for x, z in out]
    c.add(outward(nl.loft([ring(.004, .006), ring(.0005, .0025), ring(.004, 0), ring(depth, -.004)], material)))
    if lip:
        c.add(outward(nl.loft([ring(.0045, .0005), ring(-.0008, .0035), ring(-.0008, .0065), ring(.005, .009)], lip, caps=False)))
    return m


def seam(c, dy, dz, x0=None, x1=None, share=1.0):
    a, b = -c.half + .02 if x0 is None else x0, c.half - .02 if x1 is None else x1
    c.stitch([c.bent(x, dy, dz, share) for x in np.linspace(a, b, 40)])


# ---------------------------------------------------------------- GT-90: a modern grand tourer

def gt90(car):
    c = Cabin(car, drop=.135, reach=.98, edge=15.3, lift=.030)
    c.shelf()
    c.frame()
    c.sweep([(0, 0), (-.010, .002), (-.040, -.002), (-.086, -.018), (-.112, -.040), (-.116, -.058), (-.108, -.066)], "dash_soft")
    seam(c, -.074, -.0125)
    c.dash_light(-.1115, -.0685)
    c.sweep([(-.106, -.071), (-.112, -.074), (-.114, -.112), (-.108, -.116)], "wood", smoothed=False)
    # One vent slot runs the whole width under the inlay.
    c.sweep([(-.108, -.116), (-.066, -.118), (-.066, -.146), (-.112, -.150)], "trim", smoothed=False)
    for z in (-.124, -.1325, -.141):
        c.add(strip([c.bent(x, -.098, z) for x in np.linspace(-c.half + .02, c.half - .02, 44)], [(-.013, -.0012), (.013, -.0012), (.013, .0012), (-.013, .0012)], "steel_dark"))
    c.sweep([(-.112, -.150), (-.118, -.154), (-.116, -.160)], "rim", smoothed=False)
    c.sweep([(-.114, -.160), (-.124, -.176), (-.126, -.215), (-.108, -.290), (-.06, -.42), (.0, -.50)], "dash_soft")
    # Two thin screens stand clear of the dash on one piano-black spine.
    m = Matrix.Translation(c.at(c.e.x, .800, -.322)) @ level(0, -14)
    c.panel("screen_cluster", m, (.300, .0938), WHOLE)
    c.add(outward(nl.loft([[m @ Vector((x * k, y, z)) for x, z in super_ring(.075, .020, 4, 20)] for y, k in ((.012, 1), (.085, 1.35))], "piano")))
    m = Matrix.Translation(c.at(.108, .800, -.334)) @ level(-13, -14)
    c.panel("screen_center", m, (.372, .1163), WHOLE)
    c.add(outward(nl.loft([[m @ Vector((x * k, y, z)) for x, z in super_ring(.09, .020, 4, 20)] for y, k in ((.012, 1), (.085, 1.3))], "piano")))
    keys = c.mount(.10, -.130, -.200, -10)
    housing(c, keys, .155, .019, .03, "piano", .012, "rim")
    for k in range(6):
        c.rocker(on(keys, -.115 + k * .046, 0), .036, .020, "piano", "ambient_strip" if k in (1, 4) else None)

    def wheel(s):
        rim(s, circle(.183, flat=.112, p=2.25, squash=.863))
        pad(s, rounded([(-.066, -.046), (.066, -.046), (.074, .030), (.050, .050), (-.050, .050), (-.074, .030)], .022, 5))
        disc(s, .015, -.0315, "rim")
        arm(s, [(.060, -.012, .004, .026), (.095, -.008, .010, .019), (.130, -.004, .016, .015), (.174, .001, .022, .014)], "piano")
        arm(s, [(.100, -.0155, .011, .0125), (.112, -.0150, .013, .0125), (.134, -.0110, .017, .0110), (.146, -.0080, .019, .0095)], "dash")
        for k in (-1, 1):
            disc(s, .0066, -.024, "rim", (k * .123, .0148))
            plate(s, [(k * .020, -.040), (k * .040, -.040), (k * .049, -.112), (k * .031, -.114)], -.006, .004, "piano")
        paddles(s)
    c.wheel(wheel, (.560, -.352))
    c.console([(.86, -.42), (.78, -.455), (.62, -.500), (.42, -.520), (.10, -.525), (-.5, -.525)])
    c.knob(c.on_console(0, .60, .006), .024, .018, "steel_dark")
    m = c.on_console(0, .47, .006)
    c.add(block((.030, .055, .024), m @ Vector((0, -.014, 0)), "rim", .008, m.to_quaternion().to_matrix().to_4x4()), block((.024, .010, .018), m @ Vector((0, -.044, 0)), "piano", .004, m.to_quaternion().to_matrix().to_4x4()))
    for k in (-1, 1):
        c.rocker(c.on_console(k * .062, .52, .006), .030, .018, "piano", "ambient_strip")
        c.stitch([c.at(k * .112, y, -.5155) for y in np.linspace(.40, -.1, 12)])
    c.door(inlay="wood")
    c.mirror(c.at(.005, .52, .085))
    c.wipers((-.62, .72), (.10, .60))
    return c.finish()


# ---------------------------------------------------------------- Halsted: a nineties hot hatch, all right angles and buttons

def halsted(car):
    c = Cabin(car, drop=.125, reach=.985, edge=14.8, wrap=(.05, .17))
    c.shelf()
    c.frame()
    c.sweep([(0, 0), (-.012, .001), (-.090, -.010), (-.104, -.020), (-.108, -.034)], "dash", share=.8)
    c.sweep([(-.108, -.034), (-.104, -.040), (-.096, -.086), (-.100, -.092)], "dash_soft", smoothed=False, share=.8)
    c.dash_light(-.102, -.095)
    c.sweep([(-.100, -.098), (-.106, -.102), (-.098, -.200), (-.090, -.230), (-.03, -.42), (.02, -.50)], "dash", share=.8)
    # Square shroud with switch blocks either side, over a vacuum-fluorescent panel.
    x = c.e.x
    c.hood(.182, .072, (.800, -.314), (.690, -.300), "dash", 9, low=.9, thick=.014, brow=.030)
    m = Matrix.Translation(c.at(x, .796, -.314)) @ level(0, -9)
    c.panel("screen_cluster", m, (.330, .103), WHOLE, frame=.004, depth=.006, radius=.004)
    for k in (-1, 1):
        for j in range(3):
            c.rocker(Matrix.Translation(c.at(x + k * .206, .690, -.262 - .032 * j)) @ level(k * -8, -8), .024, .021, "piano", "lamp_marker" if (k, j) in ((-1, 1), (1, 0)) else None)
        c.add(block((.042, .10, .118), c.at(x + k * .206, .744, -.296), "dash", .010, level(0, -8)))
    # Centre stack: two square vents, a clock, the tape deck and three big heater dials.
    s = Matrix.Translation(c.at(.052, .752, -.385)) @ level(-6, -13)
    housing(c, s, .118, .135, .10, "dash", .012)
    for k in (-1, 1):
        c.vent(on(s, k * .056, .098), .049, .030, 5, "piano", radius=.005, upright=5)
    d = on(s, 0, .026)
    housing(c, on(d, 0, 0, -.004), .104, .030, .02, "piano", .004, "steel_dark")
    c.panel("screen_center", on(d, .012, .006, -.0052), (.118, .0369), WHOLE, case=None)
    for k in (-1, 1):
        c.knob(on(d, k * .084, .002, -.004), .012, .014, "piano", "rim")
    for k in range(6):
        c.rocker(on(d, -.050 + k * .0205, -.021, -.004), .017, .008, "steel_dark")
    c.panel("screen_center", on(s, 0, -.0195, -.004), (.060, .0136), (480, 192, 960, 300), frame=.004, depth=.004, radius=.003)
    for k in (-1, 0, 1):
        c.knob(on(s, k * .068, -.074, -.001), .023, .018, "piano", "steel_dark")
        for a in np.radians(np.linspace(215, -35, 9)):
            c.add(nl.box((.0016, .0012, .0050), on(s, k * .068 + .033 * math.cos(a), -.074 + .033 * math.sin(a), .0002) @ Vector((0, 0, 0)), "stitch", 0))
    # Right side: glovebox, grab handle and a last vent.
    c.vent(c.mount(.60, -.106, -.066, -6), .050, .026, 4, "piano", radius=.005, upright=4)
    c.vent(c.mount(-.655, -.104, -.066, -6), .046, .026, 4, "piano", radius=.005, upright=4)
    c.add(nl.tube([c.bent(q, -.112 - .026 * math.sin(math.pi * t), -.145) for q, t in ((.33, 0), (.36, .8), (.46, .5), (.56, .8), (.59, 0))], .009, "dash_soft", 10))

    def wheel(s):
        rim(s, circle(.186), .0168, .0180, (24, 156), (.0040, .0045), bands=((86, 94, "stitch"),))
        pad(s, rounded([(-.078, -.040), (.078, -.040), (.078, .040), (-.078, .040)], .012, 4), "dash", -.026)
        disc(s, .017, -.0275, "rim")
        arm(s, [(.066, -.006, .0, .030), (.110, -.004, .0, .021), (.172, .001, .0, .024)], "dash")
        for k in (-1, 1):
            for j in (-1, 1):
                plate(s, rounded([(k * .100 - .012, j * .009 - .006), (k * .100 + .012, j * .009 - .006), (k * .100 + .012, j * .009 + .006), (k * .100 - .012, j * .009 + .006)], .002, 2), -.0165, -.010, "piano", .001)
        plate(s, [(-.034, -.034), (.034, -.034), (.026, -.176), (-.026, -.176)], -.012, .004, "dash", .004)
        plate(s, rounded([(-.014, -.070), (.014, -.070), (.011, -.145), (-.011, -.145)], .008, 3), -.0135, -.010, "steel_dark", .001)
    c.wheel(wheel, (.555, -.345), 25)
    c.console([(.80, -.47), (.70, -.490), (.50, -.515), (.20, -.520), (-.5, -.50)], (.115, .095), "dash", None)
    c.stick(.0, .56, .165, "ball", "leather", plate="piano")
    c.handbrake(.035, .20)
    c.door("bolster", "steel_dark", "dash", "strap")
    c.mirror(c.at(.005, .52, .105), (.108, .026), "square", case="dash")
    c.wipers((-.62, .72), (.04, .60))
    return c.finish()


# ---------------------------------------------------------------- K-Spec: a rally saloon with this year's electronics

def kspec(car):
    c = Cabin(car, drop=.130, reach=1.00, edge=14.8, wrap=(.05, .16))
    c.shelf()
    c.frame()
    c.sweep([(0, 0), (-.012, .002), (-.060, -.006), (-.110, -.030), (-.122, -.052), (-.112, -.060)], "dash_soft")
    seam(c, -.082, -.0145)
    c.sweep([(-.112, -.060), (-.1175, -.0605), (-.1175, -.0665), (-.115, -.068)], "brushed", smoothed=False)
    c.sweep([(-.115, -.068), (-.104, -.118), (-.098, -.122)], "carbon", smoothed=False)
    c.dash_light(-.1005, -.1245)
    c.sweep([(-.098, -.127), (-.110, -.132), (-.122, -.160), (-.118, -.210)], "dash_soft")
    c.sweep([(-.118, -.210), (-.112, -.216), (-.09, -.30), (-.03, -.42), (.02, -.50)], "dash")
    x = c.e.x
    c.hood(.176, .070, (.800, -.320), (.688, -.307), "dash_soft", 4.4, low=.8, brow=.040)
    c.panel("screen_cluster", Matrix.Translation(c.at(x, .796, -.320)) @ level(0, -10), (.314, .098), WHOLE, frame=.004, depth=.006)
    c.stitch([c.at(x + a * 1.09, .694 - .034 * max(0, b), -.307 + b * 1.18) for a, b in super_ring(.176, .070, 4.4, 22, 12, 168)], up=(0, .2, 1))
    # Portrait tablet: the map over the station.
    s = Matrix.Translation(c.at(.062, .770, -.368)) @ level(-12, -13)
    housing(c, s, .108, .128, .014, "piano", .014)
    c.panel("screen_center", on(s, 0, .053, -.0006), (.190, .1193), MAP, case=None)
    c.panel("screen_center", on(s, 0, -.060, -.0006), (.190, .1005), STATION, case=None)
    c.add(outward(nl.loft([[s @ Vector((a * k, y, b * k)) for a, b in super_ring(.07, .06, 4, 20)] for y, k in ((.012, 1), (.10, 1.2))], "dash")))
    for q in (-c.half + .085, .245, .345, .640):
        c.eyeball(c.mount(q, -.118, -.092, -8), .036, "rim", 4)
    keys = c.mount(.062, -.128, -.258, -14)
    housing(c, keys, .110, .030, .05, "carbon", .008)
    c.add(c.turned([(.002, .021), (-.004, .021), (-.006, .018)], "rim", on(keys, -.074, 0), 26), c.turned([(-.004, .018), (-.009, .016), (-.009, .0001)], "caliper", on(keys, -.074, 0), 26))
    for k in range(4):
        c.toggle(on(keys, -.028 + k * .034, 0), k != 2, k == 3)

    def wheel(s):
        rim(s, circle(.180, flat=.104, p=2.2, squash=.90), .0155, .0175, (25,), (.0050, .0050), bands=((84, 96, "caliper"),))
        pad(s, rounded([(-.050, -.052), (.050, -.052), (.070, .010), (.054, .044), (-.054, .044), (-.070, .010)], .014, 4), "grip")
        disc(s, .017, -.0315, "caliper")
        disc(s, .013, -.0330, "rim")
        arm(s, [(.056, -.012, .012, .022), (.096, -.009, .020, .016), (.134, -.004, .030, .013), (.170, .001, .040, .017)], "carbon")
        for k in (-1, 1):
            disc(s, .0085, -.0225, "caliper", (k * .094, .004))
            disc(s, .0075, -.0200, "piano", (k * .118, .027))
            disc(s, .0075, -.0180, "hazard_yellow", (k * .126, .004))
        plate(s, [(-.026, -.044), (.026, -.044), (.036, -.106), (-.036, -.106)], -.008, .004, "carbon")
        plate(s, rounded([(-.015, -.060), (.015, -.060), (.020, -.096), (-.020, -.096)], .005, 3), -.0095, -.006, "trim", 0)
        paddles(s, .044, "steel_dark")
    c.wheel(wheel)
    c.console([(.84, -.44), (.74, -.475), (.55, -.505), (.25, -.515), (-.5, -.515)], (.130, .112), "dash", "carbon")
    c.stick(-.018, .46, .120, "grip", "leather", plate="rim")
    # The hydraulic handbrake stands next to the shifter.
    m = c.on_console(.078, .44)
    a, b = m @ Vector((0, 0, 0)), m @ Vector((0, -.150, .060))
    c.add(nl.tube([a, a + (b - a) * .55], .009, "steel", 12), nl.tube([a + (b - a) * .52, b], [.0150, .0165], "leather", 14), nl.tube([b, b + (b - a) * .03], .0125, "caliper", 14))
    c.add(block((.040, .080, .030), m @ Vector((0, -.012, 0)), "steel_dark", .005))
    c.door("dash_soft", "carbon", "dash", "handle")
    c.mirror(c.at(.005, .53, .095), (.116, .026), "oval")
    c.wipers((-.62, .72), (.06, .60))
    return c.finish()


# ---------------------------------------------------------------- Stateline: brushed metal, chrome and real needles

def stateline(car):
    c = Cabin(car, drop=.085, reach=.90, edge=13.6, wrap=(.01, .04))
    c.shelf()
    c.frame(visor=True)
    # A padded brow over a tall flat fascia, chrome where the two meet.
    c.sweep([(0, 0), (-.020, .004), (-.100, .002), (-.128, -.008), (-.136, -.024), (-.128, -.036), (-.110, -.038)], "dash_soft", share=.6)
    c.sweep([(-.110, -.038), (-.062, -.042), (-.060, -.050)], "trim", smoothed=False, share=.6)
    c.sweep([(-.060, -.050), (-.066, -.054), (-.074, -.196), (-.070, -.200)], "brushed", smoothed=False, share=.6)
    for z in (-.0505, -.1985):
        c.add(strip([c.bent(q, -.069 + (z + .05) * .05, z, .6) for q in np.linspace(-c.half, c.half, 44)], [(-.004, -.0030), (.004, -.0030), (.004, .0030), (-.004, .0030)], "chrome"))
    c.sweep([(-.070, -.202), (-.096, -.208), (-.112, -.222), (-.108, -.250), (-.05, -.38), (.0, -.50)], "dash_soft", share=.6)
    c.dash_light(-.100, -.2065)
    # Two deep dials and two small ones between them, another pair by the driver's right hand.
    x = c.e.x
    face_ = lambda q, z: c.mount(q, -.070 - (z + .125) * -.055, z, -4)
    housing(c, face_(x + .040, -.122), .240, .066, .012, "piano", .060, "chrome")
    for q, at in ((x - .108, SPEED), (x + .108, REVS)):
        c.dial(on(face_(q, -.122), 0, 0, -.004), .055, at, 150, "chrome", .016, cowl=.012)
    for z, at in ((-.092, SMALL[0]), (-.152, SMALL[2])):
        c.dial(on(face_(x + .218, z), 0, 0, -.003), .0245, at, 70, "chrome", .010)
    for z, m in ((-.086, "lamp_green"), (-.104, "ambient_strip")):
        c.add(c.turned([(.002, .0055), (-.003, .0055), (-.004, .004)], "chrome", on(face_(x, z), 0, 0, -.003), 14), c.turned([(-.003, .004), (-.0045, .0001)], m, on(face_(x, z), 0, 0, -.003), 14))
    # The radio has five chrome keys, two knobs and a lit tuning scale. Heater slides below.
    r = face_(.052, -.090)
    housing(c, r, .105, .032, .012, "piano", .006, "chrome")
    c.panel("screen_center", on(r, 0, .010, -.0008), (.116, .0277), (0, 40, 1024, 285), case=None)
    for k in (-1, 1):
        c.knob(on(r, k * .084, .002, 0), .0135, .020, "chrome", "piano", False)
    for k in range(5):
        c.rocker(on(r, -.044 + k * .022, -.020, -.001), .019, .010, "chrome")
    h = face_(.052, -.158)
    housing(c, h, .105, .026, .012, "piano", .006, "chrome")
    for z, at in ((.010, -.030), (-.010, .024)):
        c.add(nl.box((.150, .001, .0022), on(h, 0, z, -.0010) @ Vector((0, 0, 0)), "stitch", 0))
        c.rocker(on(h, at, z, -.003), .012, .012, "chrome")
    # Glovebox, with a chrome script plate, and round vents at both ends.
    g = face_(.43, -.124)
    housing(c, g, .170, .056, .006, "dash_soft", .010, "chrome")
    c.add(block((.095, .003, .008), on(g, .045, .022, -.002) @ Vector((0, 0, 0)), "chrome", .002))
    c.add(c.turned([(.002, .011), (-.010, .010), (-.012, .008), (-.012, .0001)], "chrome", on(g, 0, -.032), 18))
    for q in (-c.half + .055, c.half - .070):
        c.eyeball(face_(q, -.120), .036, "chrome", 4)

    def wheel(s):
        # Deep dish: the rim stands well clear of a small centre, on three drilled spokes.
        rim(s, circle(.196, 84), .0118, .0135, (), material="wood")
        for a in np.arange(26) * 2 * math.pi / 26:
            disc(s, .0034, -.0130, "chrome", (.196 * math.cos(a), .196 * math.sin(a)), .001, 8)
        for a in (0, 180, 270):
            u = np.array((math.cos(math.radians(a)), math.sin(math.radians(a))))
            v = np.array((-u[1], u[0]))
            for lo, hi, w0, w1 in ((.040, .190, .020, .014),):
                rows = []
                for t in np.linspace(0, 1, 9):
                    p, w = u * (lo + (hi - lo) * t), w0 + (w1 - w0) * t
                    y = .062 - .058 * t ** .8
                    rows.append([(p[0] + v[0] * w * k, y + dy, p[1] + v[1] * w * k) for k, dy in ((-1, 0), (1, 0), (1, .004), (-1, .004))])
                s.add(outward(nl.loft(rows, "brushed")), 34)
            for t in (.24, .46, .68):
                p = u * (.040 + .150 * t)
                disc(s, .0105 - .004 * t, .0605 - .058 * t ** .8, "trim", (p[0], p[1]), .001, 18)
        s.add(outward(nl.loft([[(r * math.cos(t), y, r * math.sin(t)) for t in np.arange(32) * 2 * math.pi / 32] for y, r in ((.080, .050), (.058, .050), (.046, .044), (.040, .034), (.038, .031))], "chrome", caps=False)), 34)
        disc(s, .032, .036, "piano", tall=.006)
        disc(s, .016, .0335, "caliper")
    c.wheel(wheel, (.545, -.330), 18)
    c.console([(.74, -.515), (.60, -.530), (.30, -.530), (-.5, -.520)], (.105, .088), "dash", "brushed")
    c.stick(0, .50, .205, "pistol", None)
    m = c.on_console(0, .50, .007)
    c.add(c.turned([(.002, .050), (-.004, .050), (-.008, .044), (-.020, .018), (-.022, .010)], "leather", m, 28), c.turned([(.001, .056), (-.004, .056), (-.006, .050)], "chrome", m, 28))
    c.door("bolster", "brushed", "dash", "crank", low=.42)
    c.mirror(c.at(.005, .53, .085), (.100, .024), "square", case="chrome")
    c.wipers((-.60, .62), (.06, .56))
    return c.finish()


# ---------------------------------------------------------------- Interceptor: a nineties GT that turns its whole dash to the driver

def interceptor(car):
    c = Cabin(car, drop=.120, reach=.985, edge=14.4, wrap=(.06, .18))
    c.shelf()
    c.frame()
    c.sweep([(0, 0), (-.014, .003), (-.070, .000), (-.104, -.018), (-.112, -.048), (-.104, -.066)], "dash")
    c.dash_light(-.1055, -.0695)
    c.sweep([(-.103, -.072), (-.112, -.078), (-.118, -.130), (-.116, -.200), (-.08, -.32), (-.02, -.44), (.02, -.50)], "dash_soft")
    x = c.e.x
    # A long low shroud flows from the instruments into the centre stack.
    c.hood(.204, .066, (.800, -.326), (.676, -.306), "dash", 2.7, low=.85, thick=.018, brow=.034)
    back = Matrix.Translation(c.at(x, .800, -.326)) @ level(0, -9)
    c.add(face(nl.mesh([on(back, a * .97, b * .95, .003) @ Vector((0, 0, 0)) for a, b in super_ring(.204, .066, 2.7, 36, low=.85)], [tuple(range(36))], "piano"), c.at(x, 0, 0)))
    for q, r, at, across in ((-.060, .055, SPEED, 150), (.060, .055, REVS, 150), (-.146, .026, SMALL[0], 70), (.146, .026, SMALL[1], 70)):
        c.dial(on(back, q, -.002 if r > .05 else -.010, -.002), r, at, across, "steel_dark", .008)
    # Centre stack canted twenty degrees, three gauges on top, a deck and climate keys under them.
    s = Matrix.Translation(c.at(.094, .760, -.372)) @ level(-22, -12)
    housing(c, s, .128, .148, .13, "dash", .022)
    c.stitch([s @ Vector((a, -.0006, b)) for a, b in ((-.120, -.13), (-.120, .125), (-.105, .141), (.105, .141), (.120, .125), (.120, -.13))], up=(0, -1, .2))
    for k, at in ((-1, SMALL[0]), (0, SMALL[2]), (1, SMALL[3])):
        g = on(s, k * .076, .098, 0, level(0, -4))
        c.dial(on(g, 0, 0, -.006), .029, at, 70, "steel_dark", .010, cowl=.006)
    for k in (-1, 1):
        c.vent(on(s, k * .060, .034), .052, .022, 4, "piano", radius=.010, upright=3)
    d = on(s, 0, -.024)
    housing(c, on(d, 0, 0, -.003), .112, .027, .02, "piano", .004, "steel_dark")
    c.panel("screen_center", on(d, 0, .003, -.0040), (.120, .0375), WHOLE, case=None)
    for k in (-1, 1):
        c.knob(on(d, k * .088, .003, -.003), .012, .015, "piano", "rim")
    keys = on(s, 0, -.082)
    housing(c, on(keys, 0, 0, -.002), .112, .024, .02, "piano", .004)
    for k in range(8):
        c.rocker(on(keys, -.090 + k * .0257, .006, -.002), .021, .013, "steel_dark", "lamp_marker" if k in (2, 5) else None)
    c.add(nl.box((.170, .001, .0020), on(keys, 0, -.013, -.0030) @ Vector((0, 0, 0)), "stitch", 0))
    c.vent(c.mount(-c.half + .10, -.112, -.108, -8), .050, .024, 4, "piano", radius=.010, upright=3)
    c.vent(c.mount(.58, -.116, -.108, -8), .058, .024, 4, "piano", radius=.010, upright=4)

    def wheel(s):
        # The period aftermarket wheel: thick suede rim, three slotted black spokes, a horn button in a ring of bolts.
        rim(s, circle(.180), .0165, .0180, (28, 152), (.0040, .0040))
        for a in (0, 180, 270):
            u = np.array((math.cos(math.radians(a)), math.sin(math.radians(a))))
            v = np.array((-u[1], u[0]))
            pt = lambda r, w: tuple(u * r + v * w)
            y = lambda r: .026 * (1 - (r - .03) / .145)
            for side in (-1, 1):
                rows = [[(*pt(r, side * w0), 0), (*pt(r, side * w1), 0)] for r, w0, w1 in ((.030, .004, .022), (.070, .0055, .0175), (.120, .0050, .0140), (.150, .003, .0150), (.172, .0, .0190))]
                quad = [[(p[0], y(r) + dy, p[1]) for p, dy in ((row[0], 0), (row[1], 0), (row[1], .0035), (row[0], .0035))] for row, r in zip(rows, (.030, .070, .120, .150, .172))]
                s.add(outward(nl.loft(quad, "steel_dark")), 34)
        s.add(outward(nl.loft([[(r * math.cos(t), yy, r * math.sin(t)) for t in np.arange(32) * 2 * math.pi / 32] for yy, r in ((.050, .046), (.018, .046), (.014, .042), (.014, .034))], "steel_dark", caps=False)), 34)
        for a in np.radians(np.arange(6) * 60 + 30):
            disc(s, .0036, .0135, "chrome", (.038 * math.cos(a), .038 * math.sin(a)), .002, 8)
        disc(s, .031, .004, "piano", tall=.016)
        disc(s, .019, .0020, "rim_gold")
    c.wheel(wheel, (.545, -.342), 21)
    c.console([(.84, -.46), (.72, -.490), (.50, -.515), (.10, -.520), (-.5, -.515)], (.128, .108), "dash_soft", "piano")
    c.stick(-.010, .54, .150, "tall", "leather", plate="steel_dark")
    c.handbrake(-.062, .22)
    c.door("dash_soft", "piano", "dash", "handle")
    c.mirror(c.at(.005, .50, .080), (.118, .025), "oval")
    c.wipers((-.60, .68), (.08, .58))
    return c.finish()


# ---------------------------------------------------------------- Meridian: low, bare and mid-engined, with its readings on the glass

def meridian(car):
    c = Cabin(car, eye=(-.34, -.10, .905), drop=.075, reach=.98, edge=14.4, wrap=(.05, .12))
    c.shelf("leather")
    c.frame()
    c.sweep([(0, 0), (-.010, .001), (-.050, -.008), (-.082, -.026), (-.090, -.040), (-.080, -.047)], "leather")
    seam(c, -.058, -.0085)
    c.sweep([(-.080, -.047), (-.086, -.051), (-.076, -.098), (-.070, -.102)], "carbon", smoothed=False)
    c.dash_light(-.0725, -.1045)
    c.sweep([(-.070, -.107), (-.080, -.112), (-.086, -.140), (-.070, -.200), (-.01, -.32), (.05, -.42), (.10, -.52)], "leather")
    x = c.e.x
    # Only a slim shift display is left on the dash. The rest is projected on the windshield.
    c.hood(.120, .034, (.830, -.298), (.752, -.290), "leather", 2.4, low=.9, thick=.010, brow=.022)
    c.panel("screen_cluster", Matrix.Translation(c.at(x, .826, -.298)) @ level(0, -10), (.196, .0400), (0, 111, 1024, 320), frame=.003, depth=.004, radius=.006)
    c.add(block((.110, .060, .010), c.bent(x, .055, .010), "piano", .004), nl.panel([c.bent(x, .055, .0) + Vector(v) for v in ((-.046, -.022, .0156), (.046, -.022, .0156), (.046, .022, .0156), (-.046, .022, .0156))], "ambient_strip"))
    # A spine of exposed switchgear falls from the dash between the seats.
    s = Matrix.Translation(c.at(.020, .800, -.392)) @ level(-14, -30)
    housing(c, s, .098, .112, .12, "carbon", .018, "rim")
    c.panel("screen_center", on(s, 0, .062, -.0008), (.168, .0525), WHOLE, frame=.003, depth=.004, radius=.006)
    for k in range(5):
        c.toggle(on(s, -.066 + k * .033, .008), k % 3 != 1, k in (0, 4))
    for k in (-1, 0, 1):
        c.knob(on(s, k * .056, -.038), .019, .016, "steel_dark", "rim")
    c.add(c.turned([(.002, .020), (-.004, .020), (-.006, .017)], "rim", on(s, 0, -.086), 26), c.turned([(-.004, .017), (-.009, .015), (-.009, .0001)], "caliper", on(s, 0, -.086), 26))
    for q in (-c.half + .095, .30, .42):
        c.eyeball(c.mount(q, -.080, -.074, -8), .027, "rim", 3)

    def wheel(s):
        rim(s, circle(.168), .0150, .0165, (26, 154), (.0045, .0045), bands=((85, 95, "stitch"),))
        for a in (0, 180, 270):
            u = np.array((math.cos(math.radians(a)), math.sin(math.radians(a))))
            v = np.array((-u[1], u[0]))
            out = [(.030, -.020), (.070, -.0145), (.120, -.0130), (.160, -.0190), (.160, .0190), (.120, .0130), (.070, .0145), (.030, .020)]
            plate(s, [tuple(u * r + v * w) for r, w in out], .010, .014, "brushed", .001)
            for r in (.062, .088, .114):
                p = u * r
                disc(s, .0070, .0095, "trim", (p[0], p[1]), .001, 16)
        disc(s, .040, .004, "steel_dark", tall=.012)
        disc(s, .027, .0010, "hazard_yellow")
        disc(s, .021, .0, "piano")
        for a in np.radians(np.arange(6) * 60):
            disc(s, .0032, .0030, "chrome", (.034 * math.cos(a), .034 * math.sin(a)), .002, 8)
        paddles(s, .056, "carbon")
    c.wheel(wheel, (.560, -.325), 20)
    c.console([(.74, -.462), (.62, -.480), (.40, -.490), (.0, -.480), (-.5, -.470)], (.110, .092), "leather", "carbon", floor=.70)
    # Open metal gate.
    m = c.on_console(-.004, .50, .006)
    turn = m.to_quaternion().to_matrix().to_4x4()
    c.add(block((.092, .006, .104), m @ Vector((0, 0, 0)), "brushed", .003, turn))
    for k in (-1, 0, 1):
        c.add(block((.0085, .002, .074), m @ Vector((k * .024, -.0032, 0)), "trim", 0, turn))
    c.add(block((.056, .002, .0085), m @ Vector((0, -.0032, 0)), "trim", 0, turn))
    a, b = m @ Vector((0, 0, 0)), m @ Vector((-.004, -.105, .012))
    c.add(nl.tube([a, b], .0052, "chrome", 12))
    c.add(outward(nl.loft([[b + Vector((.021 * math.cos(t) * math.cos(q), .021 * math.cos(t) * math.sin(q), .021 * math.sin(t))) for q in np.arange(22) * 2 * math.pi / 22] for t in np.radians(np.linspace(-80, 88, 12))], "rim")))
    c.door("leather", "carbon", "leather", "strap", low=.34)
    c.mirror(c.at(.005, .47, .075), (.108, .020), "oval")
    c.wipers((-.10, .92))
    return c.finish()


# ---------------------------------------------------------------- Zephyr: the inside of a carbon tub

def zephyr(car):
    c = Cabin(car, eye=(-.10, -.16, .850), drop=.070, reach=.96, edge=15.4, wrap=(.03, .09), door=.045, flank=.60, lift=.045)
    c.shelf("carbon", slit=False)
    c.frame("carbon", visor=False, seam=False)
    c.sweep([(0, 0), (-.006, .001), (-.022, -.006), (-.028, -.020), (-.022, -.026)], "carbon")
    c.dash_light(-.0225, -.029)
    c.sweep([(-.022, -.032), (-.030, -.036), (-.050, -.120), (-.060, -.200), (.0, -.36), (.03, -.42)], "carbon")
    x = c.e.x
    # Switch panels flank the wheel. Everything else is on the yoke or on the glass.
    left = c.mount(-c.half + .080, -.055, -.090, -18)
    housing(c, left, .058, .056, .03, "piano", .008, "steel_dark")
    for k in range(6):
        c.toggle(on(left, -.034 + (k % 3) * .034, .022 - .044 * (k // 3)), k not in (1, 5), k == 0)
    right = Matrix.Translation(c.at(.215, .800, -.350)) @ level(-20, -18)
    housing(c, right, .112, .092, .05, "piano", .010, "steel_dark")
    c.panel("screen_center", on(right, 0, .050, -.0008), (.196, .0613), WHOLE, frame=.003, depth=.003, radius=.004)
    for k in range(10):
        c.rocker(on(right, -.080 + (k % 5) * .040, -.012 - .032 * (k // 5)), .030, .022, "steel_dark", ("lamp_marker", "lamp_green", "ambient_strip", "lamp_marker", "lamp_blue")[k % 5] if k in (0, 3, 6, 7) else None)
    for k in range(3):
        c.knob(on(right, -.060 + k * .060, -.074), .011, .013, "steel_dark", "stitch")
    # Shift lights in a row on the edge of the shelf.
    for k in range(9):
        p = c.bent(x - .072 + k * .018, .008, .0085)
        c.add(block((.011, .012, .008), p, "piano", .002), nl.box((.0075, .001, .0045), p + Vector((0, -.0066, .0004)), ("lamp_green", "lamp_marker", "lamp_brake")[k // 3], 0))
    # Cage tubes run up both pillars and across the header, wrapped where a helmet could reach them.
    for k in (-1, 1):
        run = [Vector((k * (p[0] - .030), p[1] - .020, p[2] - .012)) for p in self_path(c)]
        c.add(nl.tube([Vector((k * (c.half - .02), run[0].y - .02, c.belt - .30)), *run, run[-1] + Vector((k * .012, -.50, -.03))], .0165, "steel_dark", 12))
        c.add(nl.tube([run[len(run) // 2 + 1], *run[len(run) // 2 + 2:]], .0205, "bolster", 14))
        c.add(nl.tube([Vector((k * (c.half - .012), c.e.y + .50, c.belt - .02)), Vector((k * (c.half - .012), c.e.y - .5, c.belt + .02))], .0165, "steel_dark", 12))
    a = self_path(c)[-1]
    c.add(nl.tube([Vector((q * (a[0] - .03), a[1] - .03 + .05 * (1 - abs(q)), a[2] + .034 + .035 * (1 - abs(q) ** 2))) for q in np.linspace(-1, 1, 9)], .0165, "steel_dark", 12))

    def wheel(s):
        # A yoke: two grips, a carbon plate between them, and the car's own display in the middle.
        for k in (-1, 1):
            p = spline([(k * .098, -.074), (k * .134, -.082), (k * .156, -.050), (k * .162, .004), (k * .154, .056), (k * .126, .080), (k * .092, .074)], .008)
            rings = []
            for i, (a, b) in enumerate(p):
                d = p[min(i + 1, len(p) - 1)] - p[max(i - 1, 0)]
                d = d / np.linalg.norm(d)
                t = .0165 + .002 * math.cos(i * 1.1)
                rings.append([(a + d[1] * math.cos(v) * t, math.sin(v) * .019, b - d[0] * math.cos(v) * t) for v in np.arange(14) * 2 * math.pi / 14])
            s.add(outward(nl.loft(rings, "grip")), 60)
        out = rounded([(-.112, -.066), (-.060, -.092), (.060, -.092), (.112, -.066), (.120, .040), (.086, .082), (-.086, .082), (-.120, .040)], .016, 4)
        plate(s, out, -.016, .012, "carbon", .003)
        m = Matrix.Translation((0, -.0195, .034))
        frame = rounded([(-.078, -.030), (.078, -.030), (.078, .030), (-.078, .030)], .006, 3)
        plate(s, [(a, b + .034) for a, b in frame], -.020, -.012, "piano", .002)
        w, h = .072, .0225
        v = lambda y: 1 - y / 320
        s.add(nl.mesh([m @ Vector(q) for q in ((-w, -.0016, -h), (w, -.0016, -h), (w, -.0016, h), (-w, -.0016, h))], [(0, 1, 2, 3)], "screen_cluster", [(0, v(320)), (1, v(320)), (1, v(0)), (0, v(0))]))
        for i, (a, b, m2) in enumerate(((-.100, .050, "caliper"), (.100, .050, "lamp_green"), (-.098, .018, "hazard_yellow"), (.098, .018, "lamp_blue"), (-.094, -.014, "piano"), (.094, -.014, "piano"), (-.040, -.066, "caliper"), (.040, -.066, "hazard_white"))):
            disc(s, .0098, -.0175, "steel_dark", (a, b), .004, 18)
            disc(s, .0072, -.0205, m2, (a, b), .004, 18)
        for q in (-.046, 0, .046):
            s.add(outward(nl.loft([[(q + r * math.cos(t), y, -.026 + r * math.sin(t)) for t in np.arange(20) * 2 * math.pi / 20] for y, r in ((-.014, .0145), (-.018, .0140), (-.030, .0115), (-.0305, .010), (-.0305, .0001))], "steel_dark", caps=False)), 34)
            plate(s, [(q - .0012, -.026), (q + .0012, -.026), (q + .0012, -.0155), (q - .0012, -.0155)], -.0316, -.030, "stitch", 0)
        paddles(s, .046, "carbon")
    c.wheel(wheel, (.560, -.300), 14, column=False)
    c.add(nl.tube([c.hub @ Vector((0, .010, 0)), c.hub @ Vector((0, .40, 0))], [.030, .036], "steel_dark", 18), c.turned([(.010, .040), (.012, .044), (.030, .044), (.034, .036)], "rim_gold", c.hub, 26))
    c.console([(.70, -.52), (.30, -.54), (-.5, -.54)], (.05, .04), "carbon", None, floor=.60)
    c.door("carbon", "piano", "carbon", None, vent=False, low=.32, foot=False)
    # Fire handle and the camera screen that stands in for a mirror.
    f = c.bent(.075, -.060, -.140)
    c.add(nl.tube([f, f + Vector((0, -.045, .004))], .004, "chrome", 8), nl.tube([f + Vector((-.026, -.046, .004)), f + Vector((.026, -.046, .004))], .0075, "caliper", 12))
    c.mirror(c.at(.110, .50, .062), (.086, .024), "screen", yaw=-14, stem=False)
    c.wipers((.02, .62))
    return c.finish()


def self_path(c):
    return c.pillar[::max(1, len(c.pillar) // 8)]


CABINS = {"gt90": gt90, "halsted": halsted, "kspec": kspec, "stateline": stateline, "interceptor": interceptor, "meridian": meridian, "zephyr": zephyr}
