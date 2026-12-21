import { describe, expect, it } from 'vitest';
import { deliveryFor, parseLocalArgs, spokenText, uncap } from '../tools/voices-local';

describe('voices-local: arguments', () => {
  it('defaults to chatterbox, two takes, the whole cast', () => {
    const o = parseLocalArgs([]);
    expect(o).toMatchObject({ engine: 'chatterbox', takes: 2, sample: 0, review: false, force: false, speakers: [] });
    expect(o.maxClips).toBe(Infinity);
  });

  it('parses flags with and without values', () => {
    const o = parseLocalArgs(['--review', '--sample', '3', '--speaker', 'antivirus,ghost', '--engine=turbo', '--takes', '4', '--intensity', '-0.1']);
    expect(o).toMatchObject({ review: true, sample: 3, speakers: ['antivirus', 'ghost'], engine: 'turbo', takes: 4, intensity: -0.1 });
    expect(parseLocalArgs(['--sample']).sample).toBe(1);
    expect(parseLocalArgs(['--sample', '--review'])).toMatchObject({ sample: 1, review: true });
    expect(parseLocalArgs(['--remove', '--speaker', 'ghost'])).toMatchObject({ remove: true, speakers: ['ghost'] });
  });

  it('rejects unknown options and engines', () => {
    expect(() => parseLocalArgs(['--nope'])).toThrow(/Unknown option/);
    expect(() => parseLocalArgs(['--engine', 'gemini'])).toThrow(/chatterbox or turbo/);
  });
});

describe('voices-local: delivery', () => {
  it('turns heated styles up and calm styles down, within bounds', () => {
    const hot = deliveryFor('frantic screeching panic snapping into bright fake salesman cheer', 'NO NO NO!! STOP!');
    const calm = deliveryFor('icy aristocratic amusement, languid unhurried drawl', 'How quaint.');
    const plain = deliveryFor('natural expressive delivery', 'Fine.');
    expect(hot.exaggeration).toBeGreaterThan(plain.exaggeration);
    expect(calm.exaggeration).toBeLessThan(plain.exaggeration);
    for (const d of [hot, calm, plain]) {
      expect(d.exaggeration).toBeGreaterThanOrEqual(0.32);
      expect(d.exaggeration).toBeLessThanOrEqual(0.95);
    }
    // Heated reads get lower CFG so fast delivery still breathes.
    expect(hot.cfg).toBeLessThan(calm.cfg);
  });

  it('applies the intensity shift and clamps it', () => {
    expect(deliveryFor('calm', 'ok', 5).exaggeration).toBe(0.95);
    expect(deliveryFor('calm', 'ok', -5).exaggeration).toBe(0.32);
  });
});

describe('voices-local: spoken text', () => {
  it('drops stage cues for chatterbox', () => {
    expect(spokenText('chatterbox', 'watchdog', 'idle', '*growls* Who goes there?')).toBe('Who goes there?');
  });

  it('maps Gemini vocal tags to turbo tags and drops the rest', () => {
    const s = spokenText('turbo', 'encryption', 'intro', 'Hm. Another tourist.');
    expect(s).not.toMatch(/<[^>]+>/);
    expect(s).toContain('Another tourist.');
  });
});

describe('voices-local: caps', () => {
  it('keeps real acronyms and normalises shouting and names so nothing is spelled out', () => {
    expect(uncap('OMNIDYNE thanks YOU. HTTP 429. Too many requests.')).toBe('Omnidyne thanks You. HTTP 429. Too many requests.');
    expect(uncap('I am KEYMASTER. My IV is fresh. DR. SCRUBB, PhD')).toBe('I am Keymaster. My IV is fresh. Doctor Scrubb, PhD');
    expect(uncap("DON'T touch the HSM")).toBe("Don't touch the HSM");
  });

  it('still reads ALL-CAPS lines as heated', () => {
    expect(deliveryFor('plain', 'GIVE IT BACK').exaggeration).toBeGreaterThan(deliveryFor('plain', 'give it back').exaggeration);
  });
});
