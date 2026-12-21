import { describe, expect, it } from 'vitest';
import { HEAT_STEPS, heatOf, heatReference } from '../src/ui/heat';

describe('counter heat', () => {
  it('stays cold for an ordinary early hand', () => {
    expect(heatOf('bits', 24, 1)).toBe(0);
    expect(heatOf('mult', 3, 1)).toBe(0);
  });

  it('smoulders, blazes and roars at the step ratios, and never goes past 3', () => {
    for (const kind of ['bits', 'mult'] as const) {
      const ref = heatReference(kind, 1);
      expect(heatOf(kind, ref * HEAT_STEPS[0] * 0.99, 1)).toBe(0);
      expect(Math.floor(heatOf(kind, ref * HEAT_STEPS[0], 1))).toBe(1);
      expect(Math.floor(heatOf(kind, ref * HEAT_STEPS[1], 1))).toBe(2);
      expect(heatOf(kind, ref * HEAT_STEPS[2], 1)).toBe(3);
      expect(heatOf(kind, ref * 1000, 1)).toBe(3);
    }
  });

  it('rises smoothly with the number', () => {
    let last = 0;
    for (let v = 0; v <= 400; v += 2) {
      const h = heatOf('bits', v, 1);
      expect(h).toBeGreaterThanOrEqual(last);
      last = h;
    }
  });

  it('scales with the server, so later servers need bigger numbers to burn', () => {
    expect(heatReference('mult', 2)).toBeGreaterThan(heatReference('mult', 1) * 2);
    expect(heatOf('mult', 15, 1)).toBeGreaterThan(heatOf('mult', 15, 2));
  });
});
