import { describe, it, expect } from 'vitest';
import { clampTitle, normalizeDescription, extractJson, hasInventedPrice, hasBannedWord, toSlug } from '../src/validate';

describe('strict-output validation', () => {
  it('keeps titles under 60 chars on a word boundary', () => {
    const long = 'Silent Genset Service and Annual Maintenance in Vapi Valsad Daman Gujarat';
    const t = clampTitle(long);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(long.startsWith(t.slice(0, 10))).toBe(true);
    expect(clampTitle('Short title')).toBe('Short title');
  });

  it('brings descriptions into the 120–155 window', () => {
    const tooLong = 'We provide complete silent genset service including load testing, AMC contracts, genuine spare parts and emergency breakdown support across Vapi Valsad and Daman regions';
    const a = normalizeDescription(tooLong);
    expect(a!.text.length).toBeLessThanOrEqual(155);
    const tooShort = normalizeDescription('Call us today.');
    expect(tooShort!.text.length).toBeGreaterThanOrEqual(120);
    expect(tooShort!.text.length).toBeLessThanOrEqual(155);
    expect(tooShort!.padded).toBe(true);
    // A garbage 400-char description is trimmed into the window (never published overlong).
    expect(normalizeDescription('x'.repeat(400))!.text.length).toBeLessThanOrEqual(155);
  });

  it('extracts JSON from fenced and chatty model output', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":{"b":2}} hope that helps')).toEqual({ a: { b: 2 } });
    expect(() => extractJson('no json here')).toThrow('no JSON object');
  });

  it('flags invented prices and banned words', () => {
    expect(hasInventedPrice('Best price ₹12,999 only')).toBe(true);
    expect(hasInventedPrice('Contact us for a quote')).toBe(false);
    expect(hasBannedWord('world-class service', ['world-class'])).toBe('world-class');
    expect(hasBannedWord('plain honest copy', ['world-class'])).toBeNull();
  });

  it('makes clean slugs', () => {
    expect(toSlug('Silent Genset Service — Vapi!')).toBe('silent-genset-service-vapi');
  });
});

describe('clampTitle keeps whole segments', () => {
  it('drops a cut-off phrase after a separator instead of leaving a dangling dash', async () => {
    const { clampTitle } = await import('../src/validate');
    expect(clampTitle('Silent Genset Service in Vapi | Sharma Power Systems — silent genset sales, service')).toBe('Silent Genset Service in Vapi | Sharma Power Systems');
    expect(clampTitle('Services in Vapi | Sharma Power Systems — silent genset sales and more')).toBe('Services in Vapi | Sharma Power Systems');
    expect(clampTitle('Short title | Brand')).toBe('Short title | Brand');
    expect(clampTitle('A'.repeat(70)).length).toBeLessThanOrEqual(60);
  });
});
