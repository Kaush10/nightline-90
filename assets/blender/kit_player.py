"""Player cars: every body and, for each, a cabin built up to its own glass."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mathutils import Matrix

import nl
from bodies import CARS
from cabins import CABINS


def pair(name):
    """The cabin borrows its hood and mirrors from the finished body, so the two are built together."""
    def make():
        car = CARS[name]()
        made = car.root, CABINS[name](car)
        # The game hits things with a box about the origin, so put the middle of the car there.
        ends = [v.co.y for v in next(o for o in car.root.children if o.type == "MESH").data.vertices]
        back = Matrix.Translation((0, -(min(ends) + max(ends)) / 2, 0))
        for part in (part for root in made for part in root.children):
            # The body itself is read without its own placing, so its points move instead.
            if part.name.endswith("_LOD0"):
                part.data.transform(back)
            else:
                part.location = back @ part.location
        return made
    return make


if __name__ == "__main__":
    for name in CARS:
        nl.build(f"cars/{name}.glb", {name: pair(name)}, bits=15)
