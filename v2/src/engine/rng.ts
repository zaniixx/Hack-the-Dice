/**
 * Seeded randomness.
 *
 * Everything that changes the outcome of a run draws from an Rng derived from
 * the run's seed, so a seed replays exactly. Each concern (dice, market, bosses)
 * forks its own stream, so buying something in the market cannot shift which
 * faces the dice land on.
 */

/** Hash a string to a 32-bit seed (xmur3). */
export function hashSeed(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** Small fast PRNG with a 128-bit state (sfc32). */
export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: string | number) {
    const base = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
    this.a = base;
    this.b = hashSeed(`${base}:b`);
    this.c = hashSeed(`${base}:c`);
    this.d = 1;
    for (let i = 0; i < 12; i++) this.next(); // warm up
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.a >>>= 0; this.b >>>= 0; this.c >>>= 0; this.d >>>= 0;
    let t = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    t = (t + this.d) | 0;
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  /** Uniform integer in [min, max], inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  /** An independent stream named by `label`, derived from this one's seed. */
  static stream(seed: string, label: string): Rng {
    return new Rng(`${seed}::${label}`);
  }

  /** Where the stream has got to, JSON-safe, so a saved run resumes mid-stream. */
  snapshot(): [number, number, number, number] {
    return [this.a >>> 0, this.b >>> 0, this.c >>> 0, this.d >>> 0];
  }

  /** Put the stream back exactly where `snapshot()` left it. */
  restore(state: readonly number[]): this {
    if (state.length !== 4 || state.some(n => !Number.isFinite(n))) throw new Error('bad rng state');
    [this.a, this.b, this.c, this.d] = state.map(n => n >>> 0);
    return this;
  }
}

const SEED_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** A fresh, readable six-character seed. Uses Math.random: only for new runs. */
export function randomSeed(): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
  return out;
}
