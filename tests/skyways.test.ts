import { describe, expect, it } from 'vitest';
import { FORK } from '../src/world/corridor';
import { pavement } from '../src/world/fork';
import { SKYWAYS, traceSkyway } from '../src/world/skyways';
import { makeFrame, makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track();
const ways = SKYWAYS.map((way) => traceSkyway(track, way));

describe('interchange skyways', () => {
  it('pass well over or under every lane they cross, on the expressway and on the flyover', () => {
    const f = makeFrame(), c = makeSection(), edges = { left: 0, right: 0 };
    let crossings = 0;
    for (const posts of ways) {
      for (const p of posts) {
        for (let s = Math.floor(p.s) - 60; s < p.s + 60; s += 4) {
          for (const d of [-26, -14, -2, 4, 10, 16, 21, 25]) {
            const { left, right } = pavement(s, d, sectionAt(s, c), edges);
            if (d > 0 && (d < left || d > right)) continue;
            track.sampleAt(s, d, f);
            if (Math.hypot(f.px + f.rx * d - p.x, f.pz + f.rz * d - p.z) > 9) continue;
            crossings++;
            const over = p.y - (f.py + f.ry * d);
            expect(over > 7.4 || over < -6, `s ${s} d ${d}: ${over.toFixed(1)} m`).toBe(true);
          }
        }
      }
    }
    expect(crossings).toBeGreaterThan(40);
  });

  it('climb at grades a car could drive, with no kinks', () => {
    for (const posts of ways) {
      for (let i = 1; i < posts.length; i++) {
        const a = posts[i - 1]!, b = posts[i]!, length = b.run - a.run;
        expect(length).toBeGreaterThan(0);
        expect(length).toBeLessThan(26);
        expect(Math.abs(b.y - a.y) / length).toBeLessThan(0.14);
        expect(a.rx * b.rx + a.rz * b.rz).toBeGreaterThan(0.95);
      }
    }
  });

  it('gather round the fork', () => {
    for (const posts of ways) expect(posts.some((p) => p.s > FORK.from - 1200 && p.s < FORK.to)).toBe(true);
  });
});
