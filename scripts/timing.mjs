export const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];
export const ms = (x) => Number(x.toFixed(2));

export function scriptTimings(events, legs) {
  const marks = new Map(events.filter(e => /^(from|to)-[0-9]+$/.test(e.name)).map(e => [e.name, e]));
  const timed = events.filter(e => e.dur !== undefined && e.tdur !== undefined);
  const scripts = timed.filter(e => e.name === 'FireAnimationFrame').sort((a, b) => a.ts - b.ts);
  const collections = timed.filter(e => e.name === 'MinorGC' || e.name === 'MajorGC');
  for (const [i, leg] of legs.entries()) {
    const from = marks.get(`from-${i}`), to = marks.get(`to-${i}`);
    if (!from || !to) throw new Error(`Missing trace markers for ${leg.size} ${leg.name}`);
    const within = e => e.pid === from.pid && e.tid === from.tid && e.ts > from.ts && e.ts < to.ts;
    const frames = scripts.filter(within), pauses = collections.filter(within);
    if (!frames.length) throw new Error(`Missing script timings for ${leg.size} ${leg.name}`);
    const cpu = frames.map(e => e.tdur / 1000);
    const wait = e => Math.max(0, e.dur - e.tdur);
    const stalled = frames.reduce((a, b) => wait(b) > wait(a) ? b : a);
    const collecting = new Map();
    for (const pause of pauses) {
      const frame = frames.findLast(f => f.ts <= pause.ts);
      const total = collecting.get(frame) ?? frame?.tdur ?? 0;
      const inside = frame && pause.ts < frame.ts + frame.dur;
      collecting.set(frame, inside ? total : total + pause.tdur);
    }
    Object.assign(leg, {
      blocked: ms(wait(stalled) / 1000), wall: ms(stalled.dur / 1000),
      js50: ms(quantile(cpu, .5)), js95: ms(quantile(cpu, .95)), js99: ms(quantile(cpu, .99)),
      gcs: pauses.length, gcWorst: ms(Math.max(0, ...pauses.map(e => e.tdur)) / 1000), gcFrame: ms(Math.max(0, ...collecting.values()) / 1000),
    });
  }
}
