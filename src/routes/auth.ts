// Login, logout, who-am-I and password change. Mounted under /api/auth/*.

import { Hono } from 'hono';
import {
  type AppEnv, SESSION_TTL_DAYS, clearLoginFailures, clearedSessionCookie, createSession, dummyVerify,
  hashPassword, loginLimited, normalizeEmail, passwordProblem, recordLoginFailure, sessionCookie, verifyPassword,
} from '../auth';
import { exec, one, nowIso } from '../db';

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/api/auth/login', async (c) => {
  const b = await c.req.json<{ email?: string; password?: string }>().catch(() => ({}) as { email?: string; password?: string });
  const email = normalizeEmail(b.email);
  const password = typeof b.password === 'string' ? b.password : '';
  if (!email || !password) return c.json({ error: 'email and password are required' }, 400);

  const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
  const key = `${email}|${ip}`;
  if (await loginLimited(c.env.DB, key)) {
    return c.json({ error: 'too many attempts, try again in 15 minutes' }, 429);
  }

  const user = await one<{ id: string; password_hash: string; status: string }>(
    c.env.DB, 'SELECT id, password_hash, status FROM users WHERE email = ?1', email
  );
  const ok = user ? await verifyPassword(password, user.password_hash) : (await dummyVerify(password), false);
  if (!user || !ok || user.status !== 'active') {
    await recordLoginFailure(c.env.DB, key);
    return c.json({ error: 'wrong email or password' }, 401);
  }
  await clearLoginFailures(c.env.DB, key);
  await exec(c.env.DB, 'UPDATE users SET last_login_at = ?2 WHERE id = ?1', user.id, nowIso());
  // Opportunistic clean-up of this user's expired sessions.
  await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1 AND expires_at <= ?2', user.id, nowIso());
  const { token } = await createSession(c.env.DB, user.id);
  c.header('set-cookie', sessionCookie(token, SESSION_TTL_DAYS * 86400));
  return c.json({ ok: true });
});

authRoutes.post('/api/auth/logout', async (c) => {
  const actor = c.get('actor');
  if (actor.sessionId) await exec(c.env.DB, 'DELETE FROM sessions WHERE id = ?1', actor.sessionId);
  c.header('set-cookie', clearedSessionCookie());
  return c.json({ ok: true });
});

authRoutes.get('/api/auth/me', async (c) => {
  const a = c.get('actor');
  const client = a.clientId
    ? await one<{ id: string; name: string; slug: string }>(c.env.DB, 'SELECT id, name, slug FROM clients WHERE id = ?1', a.clientId)
    : null;
  return c.json({
    kind: a.kind, role: a.role, user_id: a.userId, email: a.email, name: a.name,
    client, must_change_password: a.mustChangePassword, demo_mode: c.env.DEMO_MODE === '1',
  });
});

authRoutes.post('/api/auth/password', async (c) => {
  const a = c.get('actor');
  if (a.kind !== 'user' || !a.userId) return c.json({ error: 'the admin token has no password to change' }, 400);
  const b = await c.req.json<{ current_password?: string; new_password?: string }>().catch(() => ({}) as { current_password?: string; new_password?: string });
  const problem = passwordProblem(b.new_password);
  if (problem) return c.json({ error: problem }, 400);
  const user = await one<{ password_hash: string }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?1', a.userId);
  if (!user || !(await verifyPassword(String(b.current_password ?? ''), user.password_hash))) {
    return c.json({ error: 'current password is wrong' }, 400);
  }
  if (b.current_password === b.new_password) return c.json({ error: 'choose a new password' }, 400);
  await exec(c.env.DB, 'UPDATE users SET password_hash = ?2, must_change_password = 0 WHERE id = ?1', a.userId, await hashPassword(String(b.new_password)));
  // Sign out every other session for this user.
  await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1 AND id != ?2', a.userId, a.sessionId ?? '');
  return c.json({ ok: true });
});
