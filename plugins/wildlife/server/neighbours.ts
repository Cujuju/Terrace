import { CHUNK_SIZE, type Occupant } from '@terrace/shared';

/** Only bodies within one stride plus both radii can affect separation this tick. */
export class Neighbours {
  private readonly buckets = new Map<number, number[]>();
  private readonly columns: number;
  private readonly snapshot: readonly Occupant[];
  private readonly largestRadius: number;

  constructor(snapshot: readonly Occupant[], worldSize: number) {
    this.snapshot = snapshot;
    this.columns = Math.ceil(worldSize / CHUNK_SIZE);
    let largest = 0;
    for (let i = 0; i < snapshot.length; i++) {
      const body = snapshot[i];
      largest = Math.max(largest, body.radiusCells);
      const key = Math.floor(body.y / CHUNK_SIZE) * this.columns + Math.floor(body.x / CHUNK_SIZE);
      const bucket = this.buckets.get(key);
      if (bucket) bucket.push(i);
      else this.buckets.set(key, [i]);
    }
    this.largestRadius = largest;
  }

  around(index: number, stride: number, prey?: number): Occupant[] {
    const self = this.snapshot[index];
    const reach = self.radiusCells + stride + this.largestRadius;
    const first = (v: number) => Math.max(0, Math.floor((v - reach) / CHUNK_SIZE));
    const last = (v: number) => Math.min(this.columns - 1, Math.floor((v + reach) / CHUNK_SIZE));
    const others: Occupant[] = [];
    for (let row = first(self.y); row <= last(self.y); row++) {
      for (let col = first(self.x); col <= last(self.x); col++) {
        const bucket = this.buckets.get(row * this.columns + col);
        if (!bucket) continue;
        for (const i of bucket) {
          if (i === index || i === prey) continue;
          const other = this.snapshot[i];
          const limit = self.radiusCells + other.radiusCells + stride;
          if (Math.abs(other.x - self.x) <= limit && Math.abs(other.y - self.y) <= limit) others.push(other);
        }
      }
    }
    return others;
  }
}
