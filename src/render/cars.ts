import type { CarId } from '../sim/cars';
import type { CarKit, Rims } from './assets';

export class Cars {
  lost: () => void = () => {};
  private readonly kits = new Map<CarId, CarKit>();
  private readonly coming = new Map<CarId, Promise<CarKit>>();

  constructor(readonly first: CarId, readonly kit: CarKit, readonly rims: Rims, private readonly fetch: (car: CarId) => Promise<CarKit>) {
    this.kits.set(first, kit);
  }

  async load(car: CarId): Promise<CarKit> {
    const ready = this.kits.get(car);
    if (ready) return ready;
    let coming = this.coming.get(car);
    if (!coming) {
      coming = this.fetch(car).finally(() => this.coming.delete(car));
      this.coming.set(car, coming);
    }
    const kit = await coming;
    this.kits.set(car, kit);
    return kit;
  }

  bring(car: CarId, use: (kit: CarKit) => void): void {
    const ready = this.kits.get(car);
    if (ready) use(ready);
    else void this.load(car).then(use, () => this.lost());
  }
}
