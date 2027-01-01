/**
 * mulberry32, a small 32-bit generator (Tommy Ettinger, public domain).
 * The generated Python contains the same algorithm, so both follow the same random sequence.
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform number in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform whole number in 0..n-1. */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}
