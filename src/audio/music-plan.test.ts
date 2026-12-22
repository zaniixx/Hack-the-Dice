/**
 * The arrangement, tested without audio: the decisions in music-plan.ts are
 * pure, so the things that used to go wrong silently in v1 (a misspelt chord,
 * a layer that never switches on, a catch-up cluster after a stall) are
 * checked here.
 */
import { describe, expect, it } from 'vitest';
import { BOSS_VOICES } from '../content/boss-voices';
import {
  arrangementFor, BOSS_VARIANTS, layersAt, MOODS, PHRASE_BARS, planBar, resyncSlot,
  scheduleWindow, STEPS_PER_BAR, LAYERS,
} from './music-plan';

describe('music plan', () => {
  it('every mood has an eight-bar phrase and every note is a real, finite MIDI number', () => {
    for (const mood of MOODS) {
      const arr = arrangementFor(mood);
      expect(arr.progression).toHaveLength(PHRASE_BARS);
      for (let bar = 0; bar < 56; bar++) {
        for (const ev of planBar(arr, bar, 1).events) {
          expect(ev.step).toBeGreaterThanOrEqual(0);
          expect(ev.step).toBeLessThan(STEPS_PER_BAR);
          for (const n of ev.notes ?? []) {
            expect(Number.isFinite(n)).toBe(true);
            expect(n).toBeGreaterThan(20);
            expect(n).toBeLessThan(110);
          }
        }
      }
    }
  });

  it('has a boss variant for every boss character, each with its own key or tempo', () => {
    const seen = new Set<string>();
    for (const id of Object.keys(BOSS_VOICES)) {
      expect(BOSS_VARIANTS[id], id).toBeDefined();
      const a = arrangementFor('boss', id);
      expect(a.variant).toBe(id);
      seen.add(`${a.tonic}:${a.bpm}`);
    }
    expect(seen.size).toBe(Object.keys(BOSS_VOICES).length);
  });

  it('layers switch on in order as intensity rises', () => {
    let prev = 0;
    for (let i = 0; i <= 20; i++) {
      const n = layersAt(i / 20).length;
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
    expect(layersAt(0)).toEqual(['pad']);
    expect(layersAt(1)).toEqual(Object.keys(LAYERS));
  });

  it('a hot bar has more going on than a calm one', () => {
    const arr = arrangementFor('node');
    expect(planBar(arr, 0, 0.95).events.length).toBeGreaterThan(planBar(arr, 0, 0.2).events.length * 3);
  });

  it('fills land on every fourth bar and nowhere else', () => {
    const arr = arrangementFor('node');
    for (let bar = 0; bar < 16; bar++) {
      const plan = planBar(arr, bar, 0.7);
      expect(plan.fill).toBe(bar % 4 === 3);
      expect(plan.events.some(e => e.voice === 'tom')).toBe(bar % 4 === 3);
    }
    // Sparse moods get a riser instead of a tom run.
    const quiet = planBar(arrangementFor('traced'), 3, 0.2);
    expect(quiet.events.some(e => e.voice === 'riser')).toBe(true);
  });

  it('a (chord, melody) pair does not repeat for 56 bars', () => {
    const arr = arrangementFor('boss', 'watchdog');
    const sig = (bar: number) => JSON.stringify(planBar(arr, bar, 0.7).events.filter(e => e.voice === 'lead'));
    expect(sig(0)).not.toEqual(sig(8));
    expect(sig(0)).not.toEqual(sig(7));
    expect(sig(0)).toEqual(sig(56));
  });

  it('a late scheduler skips instead of stacking missed steps', () => {
    // On time: a normal window.
    const ok = scheduleWindow(1.0, 0.95, 0.1, 0.16);
    expect(ok.times).toEqual([1.0, 1.1]);
    // Half a second late: resyncs just after now, no cluster of past steps.
    const late = scheduleWindow(1.0, 1.5, 0.1, 0.16);
    expect(late.times.length).toBeLessThanOrEqual(2);
    for (const t of late.times) expect(t).toBeGreaterThan(1.5);
    expect(resyncSlot(1, 1.5).skipped).toBe(true);
  });
});
