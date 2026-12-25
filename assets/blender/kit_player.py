"""Player cars: seven bodies and, for each, a cabin built up to its own glass."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl
from bodies import CARS
from cabins import CABINS


def pair(name):
    """The cabin borrows its hood and mirrors from the finished body, so the two are built together."""
    def make():
        car = CARS[name]()
        return car.root, CABINS[name](car)
    return make


if __name__ == "__main__":
    nl.build("player.glb", {name: pair(name) for name in CARS}, bits=15)
