/** Rain builds from lake mist into a squall. The second pulse lights the same cloud bank. */
export class Storm {
  intensity = 1;
  flash = 0;
  private phase = 36;

  step(dt: number, sky: number): boolean {
    const previous = this.phase;
    const t = this.phase = (previous + dt) % 64;
    const rain = Math.max(0, Math.min(1, (t - 7) / 28, (64 - t) / 13));
    this.intensity = .2 + .8 * rain * rain * (3 - 2 * rain);
    const age = t - 47;
    const flash = age < 0 || age > 1 ? 0 : age < .18 ? .4 * Math.exp(-age * 15) : .55 * Math.exp(-8 * (age - .18));
    this.flash = sky * flash;
    return previous < 47 && age >= 0 && sky > 0;
  }
}
