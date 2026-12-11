import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMeta, pickSeoPlugin, readSeo, listContent } from '../src/wp';
import { effectiveSeoPlugin, validateSettings } from '../src/settings';
import type { Env } from '../src/types';

const env = {} as Env; // not demo mode: these tests talk to a fake WordPress
const site = { url: 'https://shop.example.com', username: 'editor', appPassword: 'xxxx yyyy' };

/** A fake WordPress that stores SEO fields the way each plugin exposes them over REST. */
function fakeWp(plugin: 'rank_math' | 'aioseo', initial: { title: string; description: string }) {
  const state = { ...initial };
  const calls: { method: string; path: string; body: any }[] = [];
  const item = () => plugin === 'aioseo'
    ? { id: 7, title: { rendered: 'Page' }, content: { raw: 'x' }, meta: {}, aioseo_meta_data: { title: state.title, description: state.description, keyphrases: { focus: { keyphrase: 'genset repair' } } } }
    : { id: 7, title: { rendered: 'Page' }, content: { raw: 'x' }, meta: { rank_math_title: state.title, rank_math_description: state.description } };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init?.method ?? 'GET', path: u.pathname, body });
    if (!/^\/wp-json\/wp\/v2\/(pages|posts)/.test(u.pathname)) return new Response('no route', { status: 404 });
    if (init?.method === 'POST') {
      if (plugin === 'aioseo' && body?.aioseo_meta_data) Object.assign(state, body.aioseo_meta_data);
      if (plugin === 'rank_math' && body?.meta) {
        if (body.meta.rank_math_title !== undefined) state.title = body.meta.rank_math_title;
        if (body.meta.rank_math_description !== undefined) state.description = body.meta.rank_math_description;
      }
    }
    if (/\/(pages|posts)$/.test(u.pathname)) return Response.json(u.pathname.endsWith('pages') ? [item()] : []);
    return Response.json(item());
  });
  vi.stubGlobal('fetch', fetchMock);
  return { state, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('SEO plugin fields', () => {
  it('reads AIOSEO and Rank Math fields, treating blanks as missing', () => {
    expect(readSeo({ aioseo_meta_data: { title: 'T', description: '', keyphrases: '{"focus":{"keyphrase":"kw"}}' } }, 'aioseo'))
      .toEqual({ title: 'T', description: null, focus_keyword: 'kw' });
    expect(readSeo({ meta: { _rank_math_title: 'R', rank_math_description: 'D' } }, 'rank_math'))
      .toEqual({ title: 'R', description: 'D', focus_keyword: null });
  });

  it('writes AIOSEO titles through aioseo_meta_data and verifies them', async () => {
    const wp = fakeWp('aioseo', { title: 'Old', description: 'Old desc' });
    const r = await applyMeta(env, { ...site, seo: 'aioseo' }, 7, 'page', { title: 'New title', description: 'New desc', focus_keyword: 'kw' });
    expect(r).toEqual({ applied: true, verified: true, before: { title: 'Old', description: 'Old desc' } });
    const write = wp.calls.find((c) => c.method === 'POST')!;
    expect(write.path).toBe('/wp-json/wp/v2/pages/7');
    expect(write.body).toEqual({ aioseo_meta_data: { title: 'New title', description: 'New desc' } });
    expect(wp.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('stops clearly when AIOSEO fields are missing instead of writing blind', async () => {
    fakeWp('rank_math', { title: 'Old', description: 'Old' });
    await expect(applyMeta(env, { ...site, seo: 'aioseo' }, 7, 'page', { title: 'a', description: 'b' })).rejects.toThrow(/AIOSEO fields are not available/);
  });

  it('keeps Rank Math working, on the plural REST route', async () => {
    const wp = fakeWp('rank_math', { title: 'Old', description: 'Old desc' });
    const r = await applyMeta(env, { ...site }, 7, 'post', { title: 'New', description: 'Desc', focus_keyword: 'kw' });
    expect(r.verified).toBe(true);
    expect(wp.calls.every((c) => c.path === '/wp-json/wp/v2/posts/7')).toBe(true);
  });

  it('lists pages with AIOSEO fields', async () => {
    fakeWp('aioseo', { title: 'Hello', description: 'World' });
    const pages = await listContent(env, { ...site, seo: 'aioseo' });
    expect(pages[0]).toMatchObject({ id: 7, meta_title: 'Hello', meta_description: 'World', focus_keyword: 'genset repair' });
  });

  it('detects the plugin from REST namespaces', () => {
    expect(pickSeoPlugin(['wp/v2', 'aioseo/v1']).plugin).toBe('aioseo');
    expect(pickSeoPlugin(['wp/v2', 'rankmath/v1']).plugin).toBe('rank_math');
    expect(pickSeoPlugin(['wp/v2', 'rankmath/v1', 'aioseo/v1']).plugin).toBe('rank_math');
    expect(pickSeoPlugin(['wp/v2']).plugin).toBeNull();
  });

  it('uses the chosen plugin, then the detected one, then Rank Math', () => {
    expect(effectiveSeoPlugin({ seo_plugin: 'aioseo', seo_plugin_detected: 'rank_math' })).toBe('aioseo');
    expect(effectiveSeoPlugin({ seo_plugin: 'auto', seo_plugin_detected: 'aioseo' })).toBe('aioseo');
    expect(effectiveSeoPlugin({ seo_plugin: 'auto', seo_plugin_detected: null })).toBe('rank_math');
    expect('error' in validateSettings({ seo_plugin: 'yoast' })).toBe(true);
  });
});
