import { describe, it, expect } from 'vitest';
import { normalizeWpUrl } from '../src/validate';
import { queueBatch, queueShouldRetry } from '../src/queue';

describe('WordPress address clean-up', () => {
  it('adds https:// to a bare domain and keeps only the origin', () => {
    expect(normalizeWpUrl('chartrick.com')).toBe('https://chartrick.com');
    expect(normalizeWpUrl('  https://chartrick.com/blog/ ')).toBe('https://chartrick.com');
    expect(normalizeWpUrl('www.example.co.in/')).toBe('https://www.example.co.in');
  });
  it('refuses plain http, junk and empty input', () => {
    expect(normalizeWpUrl('http://chartrick.com')).toBeNull();
    expect(normalizeWpUrl('not a url')).toBeNull();
    expect(normalizeWpUrl('')).toBeNull();
    expect(normalizeWpUrl(undefined)).toBeNull();
  });
});

describe('queue retries', () => {
  it('retries once, then stops', () => {
    expect(queueShouldRetry(1)).toBe(true);
    expect(queueShouldRetry(2)).toBe(false);
    expect(queueShouldRetry(3)).toBe(false);
  });
  it('acks instead of retrying on the second failed delivery', async () => {
    const calls: string[] = [];
    const msg = (attempts: number) => ({
      attempts, body: { kind: 'audit', runId: 'run_x', clientId: 'cl_x', siteId: 's_x' },
      ack: () => calls.push(`ack${attempts}`), retry: () => calls.push(`retry${attempts}`),
    });
    // An env whose DB throws makes handleJob fail; markRunFailed's own failure is swallowed.
    const env = { DB: { prepare: () => { throw new Error('db down'); }, exec: () => { throw new Error('db down'); }, batch: () => { throw new Error('db down'); } } } as any;
    await queueBatch({ messages: [msg(1), msg(2)] } as any, env);
    expect(calls).toEqual(['retry1', 'ack2']);
  });
});

import { CLINE_PASS_FALLBACK, clineModelFrom, DEFAULT_CLINE_MODEL } from '../src/ai';
describe('Cline model id', () => {
  it('keeps provider/model ids and falls back for anything else', () => {
    expect(clineModelFrom('anthropic/claude-sonnet-4-6')).toBe('anthropic/claude-sonnet-4-6');
    expect(clineModelFrom(' deepseek/deepseek-chat ')).toBe('deepseek/deepseek-chat');
    expect(clineModelFrom('deepseek-chat')).toBe(DEFAULT_CLINE_MODEL);
    expect(clineModelFrom('')).toBe(DEFAULT_CLINE_MODEL);
    expect(clineModelFrom(undefined)).toBe(DEFAULT_CLINE_MODEL);
    expect(clineModelFrom('"deepseek/deepseek-chat"')).toBe(DEFAULT_CLINE_MODEL);
    expect(DEFAULT_CLINE_MODEL).toBe('cline-pass/deepseek-v4.1-flash');
    expect(CLINE_PASS_FALLBACK.startsWith('cline-pass/')).toBe(true);
    expect(CLINE_PASS_FALLBACK).not.toBe(DEFAULT_CLINE_MODEL);
    expect(clineModelFrom('cline-pass/deepseek-v4.1-flash')).toBe('cline-pass/deepseek-v4.1-flash');
  });
});
