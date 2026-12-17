import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth';
import { MASTER, addClient, call, loginAs, makeEnv } from './helpers/http';

describe('passwords', () => {
  it('hashes with a salt and verifies only the right password', async () => {
    const a = await hashPassword('correct horse battery', 1000);
    const b = await hashPassword('correct horse battery', 1000);
    expect(a).not.toBe(b);
    expect(a.startsWith('pbkdf2$1000$')).toBe(true);
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('wrong horse battery', a)).toBe(false);
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
  });
});

describe('auth gate', () => {
  it('keeps health public and everything else behind a login', async () => {
    const env = makeEnv();
    expect((await call(env, 'GET', '/api/health')).status).toBe(200);
    expect((await call(env, 'GET', '/api/clients')).status).toBe(401);
    expect((await call(env, 'GET', '/api/clients', { token: 'wrong-token-value-123456' })).status).toBe(401);
    expect((await call(env, 'GET', '/api/clients', { token: MASTER })).status).toBe(200);
  });

  it('forces a password change before anything else, then lets the user in', async () => {
    const env = makeEnv();
    const created = await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'Team@Agency.test', role: 'agency_editor' } });
    expect(created.status).toBe(201);
    const login = await call(env, 'POST', '/api/auth/login', { body: { email: 'team@agency.test', password: created.json.temp_password } });
    expect(login.status).toBe(200);
    expect(login.json.token).toBeUndefined();
    const setCookie = login.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    const cookie = /sp_session=([^;]+)/.exec(setCookie)![1];

    const me = await call(env, 'GET', '/api/auth/me', { cookie });
    expect(me.json.must_change_password).toBe(true);
    expect((await call(env, 'GET', '/api/clients', { cookie })).status).toBe(403);

    const weak = await call(env, 'POST', '/api/auth/password', { cookie, body: { current_password: created.json.temp_password, new_password: 'short' } });
    expect(weak.status).toBe(400);
    const ok = await call(env, 'POST', '/api/auth/password', { cookie, body: { current_password: created.json.temp_password, new_password: 'a-long-new-password-1' } });
    expect(ok.status).toBe(200);
    expect((await call(env, 'GET', '/api/clients', { cookie })).status).toBe(200);
  });

  it('rejects a wrong password the same way as an unknown email', async () => {
    const env = makeEnv();
    await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'a@agency.test', role: 'agency_admin' } });
    const wrong = await call(env, 'POST', '/api/auth/login', { body: { email: 'a@agency.test', password: 'nope-nope-nope' } });
    const unknown = await call(env, 'POST', '/api/auth/login', { body: { email: 'b@agency.test', password: 'nope-nope-nope' } });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.json).toEqual(unknown.json);
  });

  it('locks out after 10 failed logins from one address', async () => {
    const env = makeEnv();
    for (let i = 0; i < 10; i++) {
      expect((await call(env, 'POST', '/api/auth/login', { body: { email: 'x@agency.test', password: 'bad-password' } })).status).toBe(401);
    }
    expect((await call(env, 'POST', '/api/auth/login', { body: { email: 'x@agency.test', password: 'bad-password' } })).status).toBe(429);
    // A different address is not affected.
    expect((await call(env, 'POST', '/api/auth/login', { ip: '5.6.7.8', body: { email: 'x@agency.test', password: 'bad-password' } })).status).toBe(401);
  });

  it('blocks cross-site writes made with the cookie', async () => {
    const env = makeEnv();
    const { cookie } = await loginAs(env, 'admin@agency.test', 'agency_admin');
    const evil = await call(env, 'POST', '/api/users', { cookie, origin: 'https://evil.example', body: { email: 'c@x.test', role: 'agency_admin' } });
    expect(evil.status).toBe(403);
    const none = await call(env, 'POST', '/api/users', { cookie, origin: null, body: { email: 'c@x.test', role: 'agency_admin' } });
    expect(none.status).toBe(403);
    const same = await call(env, 'POST', '/api/users', { cookie, body: { email: 'c@x.test', role: 'agency_admin' } });
    expect(same.status).toBe(201);
  });

  it('expires sessions and logs out', async () => {
    const env = makeEnv();
    const { cookie } = await loginAs(env, 'ed@agency.test', 'agency_editor');
    expect((await call(env, 'POST', '/api/auth/logout', { cookie })).status).toBe(200);
    expect((await call(env, 'GET', '/api/auth/me', { cookie })).status).toBe(401);

    const second = await loginAs(env, 'ed2@agency.test', 'agency_editor');
    await env.DB.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    expect((await call(env, 'GET', '/api/auth/me', { cookie: second.cookie })).status).toBe(401);
  });

  it('cuts off a disabled user straight away', async () => {
    const env = makeEnv();
    const { cookie, id } = await loginAs(env, 'gone@agency.test', 'agency_editor');
    expect((await call(env, 'PATCH', `/api/users/${id}`, { token: MASTER, body: { status: 'disabled' } })).status).toBe(200);
    expect((await call(env, 'GET', '/api/clients', { cookie })).status).toBe(401);
  });
});

describe('roles', () => {
  it('lets editors work but keeps admin-only actions for admins', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const { cookie } = await loginAs(env, 'ed@agency.test', 'agency_editor');
    expect((await call(env, 'GET', '/api/clients', { cookie })).status).toBe(200);
    expect((await call(env, 'GET', '/api/users', { cookie })).status).toBe(403);
    expect((await call(env, 'POST', '/api/users', { cookie, body: { email: 'z@x.test', role: 'agency_admin' } })).status).toBe(403);
    expect((await call(env, 'PATCH', '/api/clients/cl_a', { cookie, body: { name: 'x' } })).status).toBe(403);
  });

  it('keeps client logins out of the agency side', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const { cookie } = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    for (const p of ['/api/clients', '/api/clients/cl_a', '/api/dashboard', '/api/approvals', '/api/logs', '/api/users', '/api/billing']) {
      expect((await call(env, 'GET', p, { cookie })).status, p).toBe(403);
    }
    const me = await call(env, 'GET', '/api/auth/me', { cookie });
    expect(me.json.role).toBe('client_owner');
    expect(me.json.client.id).toBe('cl_a');
  });

  it('requires a client for client logins and refuses duplicate emails', async () => {
    const env = makeEnv();
    expect((await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'o@a.test', role: 'client_owner' } })).status).toBe(400);
    expect((await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'o@a.test', role: 'client_owner', client_id: 'missing' } })).status).toBe(404);
    expect((await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'o@a.test', role: 'agency_editor' } })).status).toBe(201);
    expect((await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'O@A.test', role: 'agency_editor' } })).status).toBe(409);
  });
});
