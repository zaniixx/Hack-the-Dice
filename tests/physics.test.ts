/**
 * Throws must settle quickly. Playback is real time, so the simulated length
 * of a throw is exactly how long the player waits: a die balanced on an edge
 * used to hold the table for several seconds. This pins the worst case.
 */
import { describe, expect, it } from 'vitest';
import { simulateThrow, SIM_HZ, type ThrownDie } from '../src/physics/dice-sim';
import { restFacesFor, solidForType } from '../src/physics/solids';

const BOUNDS = { hx: 6.4, hz: 3.4, wallHeight: 0.7 };
const POOLS: Record<string, string[]> = {
  plain: ['d6', 'd6', 'd6', 'd6', 'd6'],
  mixed: ['d6', 'd8', 'd12', 'd20', 'coin', 'lego', 'gum', 'battery'],
  crowded: ['d6', 'd6', 'd6', 'd6', 'd8', 'd20', 'd50', 'coin'],
};

function throwOnce(types: string[]): number {
  const thrown: ThrownDie[] = types.map((type, i) => {
    const value = 1 + Math.floor(Math.random() * 4);
    return { id: i + 1, solid: solidForType(type), accept: restFacesFor(type, value) };
  });
  return simulateThrow(BOUNDS, thrown, []).steps / SIM_HZ;
}

describe('throw settling', () => {
  for (const [name, types] of Object.entries(POOLS)) {
    it(`${name} pool: every throw settles within 3 s, most within 2 s`, () => {
      const times = Array.from({ length: name === 'plain' ? 60 : 70 }, () => throwOnce(types)).sort((a, b) => a - b);
      const median = times[Math.floor(times.length / 2)];
      const p90 = times[Math.floor(times.length * 0.9)];
      const max = times[times.length - 1];
      console.log(`${name}: median ${median.toFixed(2)}s  p90 ${p90.toFixed(2)}s  max ${max.toFixed(2)}s`);
      expect(max).toBeLessThanOrEqual(3);
      expect(median).toBeLessThanOrEqual(2);
    });
  }
});
