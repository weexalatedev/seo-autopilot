// User management for agency admins: /api/users/*.
// Client owners manage their own viewers through /api/portal/users (routes/portal.ts).

import { Hono } from 'hono';
import { type AppEnv, type Role, ROLES, hashPassword, isClientRole, normalizeEmail, tempPassword } from '../auth';
import { exec, many, nowIso, one } from '../db';
import { newId } from '../ids';

export const userRoutes = new Hono<AppEnv>();

export interface NewUserInput { email: unknown; name?: unknown; role: unknown; client_id?: unknown }

/** Creates a user with a one-time temporary password. Returns the password once; it is never stored. */
export async function createUser(db: D1Database, input: NewUserInput): Promise<{ ok: true; id: string; temp_password: string } | { ok: false; status: 400 | 404 | 409; error: string }> {
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, status: 400, error: 'a valid email is required' };
  const role = input.role as Role;
  if (!ROLES.includes(role)) return { ok: false, status: 400, error: `role must be one of ${ROLES.join(', ')}` };
  let clientId: string | null = null;
  if (isClientRole(role)) {
    if (typeof input.client_id !== 'string' || !input.client_id) return { ok: false, status: 400, error: 'client_id is required for client logins' };
    if (!(await one(db, 'SELECT id FROM clients WHERE id = ?1', input.client_id))) return { ok: false, status: 404, error: 'client not found' };
    clientId = input.client_id;
  }
  if (await one(db, 'SELECT id FROM users WHERE email = ?1', email)) return { ok: false, status: 409, error: 'a login with this email already exists' };
  const id = newId('usr');
  const password = tempPassword();
  await exec(
    db,
    `INSERT INTO users (id, email, name, role, client_id, password_hash, status, must_change_password, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', 1, ?7)`,
    id, email, typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '', role, clientId, await hashPassword(password), nowIso()
  );
  return { ok: true, id, temp_password: password };
}

userRoutes.get('/api/users', async (c) => {
  const clientId = c.req.query('client_id');
  const sql = `SELECT u.id, u.email, u.name, u.role, u.client_id, u.status, u.must_change_password, u.last_login_at, u.created_at,
                      cl.name AS client_name
                 FROM users u LEFT JOIN clients cl ON cl.id = u.client_id`;
  const rows = clientId
    ? await many<any>(c.env.DB, `${sql} WHERE u.client_id = ?1 ORDER BY u.created_at ASC`, clientId)
    : await many<any>(c.env.DB, `${sql} ORDER BY u.created_at ASC`);
  return c.json({ users: rows });
});

userRoutes.post('/api/users', async (c) => {
  const b = await c.req.json<NewUserInput>().catch(() => null);
  if (!b) return c.json({ error: 'JSON body required' }, 400);
  const r = await createUser(c.env.DB, b);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ ok: true, id: r.id, temp_password: r.temp_password }, 201);
});

userRoutes.patch('/api/users/:id', async (c) => {
  const id = c.req.param('id');
  const actor = c.get('actor');
  const user = await one<{ id: string; role: Role; client_id: string | null }>(c.env.DB, 'SELECT id, role, client_id FROM users WHERE id = ?1', id);
  if (!user) return c.json({ error: 'not found' }, 404);
  const b = await c.req.json<{ name?: string; role?: Role; status?: string; client_id?: string | null }>().catch(() => ({}) as Record<string, never>);
  if (actor.userId === id && ((b.role && b.role !== user.role) || b.status === 'disabled')) {
    return c.json({ error: 'you cannot change your own role or disable yourself' }, 400);
  }
  const role = b.role ?? user.role;
  if (!ROLES.includes(role)) return c.json({ error: 'invalid role' }, 400);
  const clientId = isClientRole(role) ? (b.client_id !== undefined ? b.client_id : user.client_id) : null;
  if (isClientRole(role)) {
    if (!clientId || !(await one(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', clientId))) return c.json({ error: 'client login needs a valid client_id' }, 400);
  }
  if (b.status !== undefined && !['active', 'disabled'].includes(b.status)) return c.json({ error: 'status must be active or disabled' }, 400);
  await exec(
    c.env.DB,
    'UPDATE users SET name = COALESCE(?2, name), role = ?3, client_id = ?4, status = COALESCE(?5, status) WHERE id = ?1',
    id, typeof b.name === 'string' ? b.name.trim().slice(0, 120) : null, role, clientId, b.status ?? null
  );
  // Any change to role, client or status signs the user out everywhere.
  if (role !== user.role || clientId !== user.client_id || b.status === 'disabled') {
    await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1', id);
  }
  return c.json({ ok: true });
});

userRoutes.post('/api/users/:id/reset-password', async (c) => {
  const id = c.req.param('id');
  if (!(await one(c.env.DB, 'SELECT id FROM users WHERE id = ?1', id))) return c.json({ error: 'not found' }, 404);
  const password = tempPassword();
  await exec(c.env.DB, 'UPDATE users SET password_hash = ?2, must_change_password = 1 WHERE id = ?1', id, await hashPassword(password));
  await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1', id);
  return c.json({ ok: true, temp_password: password });
});

userRoutes.delete('/api/users/:id', async (c) => {
  const id = c.req.param('id');
  if (c.get('actor').userId === id) return c.json({ error: 'you cannot delete your own login' }, 400);
  await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1', id);
  await exec(c.env.DB, 'DELETE FROM users WHERE id = ?1', id);
  return c.json({ ok: true });
});
