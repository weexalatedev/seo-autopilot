// WeExalate SEO Pilot — shadcn-style agency admin (vanilla JS, no build step).
// Design system lives in /styles.css (shadcn zinc tokens, light + dark).

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '')
  .replace(/&/g, '\x26amp;')
  .replace(/</g, '\x26lt;')
  .replace(/>/g, '\x26gt;')
  .replace(/"/g, '\x26quot;')
  .replace(/'/g, '\x26#39;');
const inr = (paise) => '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const when = (iso) => (iso ? new Date(String(iso).includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const day = (iso) => (iso ? new Date(String(iso).includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—');
const initials = (name) => (name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

const TOKEN_KEY = 'sp_admin_token';
let TOKEN = localStorage.getItem(TOKEN_KEY) || '';
const state = { clients: [], dash: null, clientsLoaded: false, me: null, openAlerts: 0, newRequests: 0 };
const demoMode = () => state.me?.demo_mode === true;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) showLogin('Your session ended. Please sign in again.');
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}
const isAdmin = () => state.me?.role === 'agency_admin';
const isClientUser = () => state.me?.role === 'client_owner' || state.me?.role === 'client_viewer';

async function loadClients(force = false) {
  if (state.clientsLoaded && !force) return state.clients;
  const [list, dash] = await Promise.all([api('/api/clients'), api('/api/dashboard')]);
  state.clients = list.clients;
  state.dash = dash;
  state.clientsLoaded = true;
  renderSideClients();
  renderPendingCount();
  return state.clients;
}

/* ---------- icons (lucide-style, stroke-2) ---------- */
const P = {
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  filetext: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  creditcard: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  chevright: '<path d="m9 18 6-6-6-6"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  chevsleft: '<path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  dollar: '<line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  trendup: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1 1 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  blueprint: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>',
  chart: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
};
const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? ''}</svg>`;
/* ---------- theme ---------- */
function applyTheme(pref) {
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  $('#themeBtn').innerHTML = icon(dark ? 'sun' : 'moon');
}
function cycleTheme() {
  const cur = localStorage.getItem('sp-theme') || 'system';
  const next = cur === 'system' ? 'light' : cur === 'light' ? 'dark' : 'system';
  localStorage.setItem('sp-theme', next);
  applyTheme(next);
  toast('Theme', `Switched to ${next} mode`);
}

/* ---------- toasts (sonner-style) ---------- */
function toast(title, desc = '', variant = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.innerHTML = `${icon(variant === 'err' ? 'alert' : 'check')}<div><div class="toast-title">${esc(title)}</div>${desc ? `<div class="toast-desc">${esc(desc)}</div>` : ''}</div>`;
  $('#toaster').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 4200);
}

/* ---------- badges ---------- */
function statusBadge(s) {
  const map = { done: ['success', 'Done'], running: ['secondary', 'Running', 1], queued: ['outline', 'Queued'], paused: ['warning', 'Paused'], failed: ['destructive', 'Failed'], published: ['success', 'Live'], reverted: ['secondary', 'Undone'], pending: ['warning', 'Waiting for you'], rejected: ['secondary', 'Rejected'] };
  const m = map[s] ?? ['outline', s];
  return `<span class="badge ${m[0]} ${m[2] ? 'badge-dot pulse' : ''}">${esc(m[1])}</span>`;
}
function logBadge(s) {
  const map = { done: ['success', 'Done'], approved: ['success', 'Approved'], awaiting_approval: ['warning', 'Awaiting you'], rejected: ['secondary', 'Rejected'], failed: ['destructive', 'Failed'], paused: ['warning', 'Paused'], alert: ['warning', 'Alert'] };
  const m = map[s] ?? ['outline', s];
  return `<span class="badge ${m[0]}">${esc(m[1])}</span>`;
}
function healthBadge(h) {
  return h === 'ok' ? '<span class="badge success">Healthy</span>' : h === 'error' ? '<span class="badge destructive">Check site</span>' : '<span class="badge warning">Setup</span>';
}
const planBadge = (p) => `<span class="badge outline">${esc(p)}</span>`;
const agentBadge = (a) => `<span class="badge secondary">${esc(a)}</span>`;

/* ---------- skeletons & empty states ---------- */
const skCards = (n = 4) => `<div class="kpis">${Array.from({ length: n }, () => '<div class="card"><div class="card-content"><div class="sk" style="height:.9rem;width:40%"></div><div class="sk" style="height:1.6rem;width:60%;margin-top:.6rem"></div><div class="sk" style="height:.7rem;width:80%;margin-top:.6rem"></div></div></div>').join('')}</div>`;
const skRows = (rows = 5) => `<div class="card"><div class="card-content">${Array.from({ length: rows }, () => '<div class="sk" style="height:1.1rem;margin:.85rem 0"></div>').join('')}</div></div>`;
function emptyState(iconName, title, desc, cta = '') {
  return `<div class="empty">${icon(iconName)}<div class="empty-title">${esc(title)}</div><div class="empty-desc">${esc(desc)}</div>${cta}</div>`;
}
/* ---------- overlays: dialog / sheet / confirm ---------- */
function closeOverlay(node) {
  const ov = node?.__overlay;
  node?.remove();
  ov?.remove();
}
function openDialog({ title, desc = '', body = '', footer = '', lg = false }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  const dlg = document.createElement('div');
  dlg.className = `dialog${lg ? ' dialog-lg' : ''}`;
  dlg.innerHTML = `
    <button class="btn btn-ghost btn-icon btn-sm dialog-close" aria-label="Close">${icon('x')}</button>
    <div class="dialog-header"><div class="dialog-title">${esc(title)}</div>${desc ? `<div class="dialog-desc">${desc}</div>` : ''}</div>
    <div class="dialog-body">${body}</div>
    ${footer ? `<div class="dialog-footer">${footer}</div>` : ''}`;
  dlg.__overlay = ov;
  $('#overlayRoot').append(ov, dlg);
  ov.addEventListener('click', () => closeOverlay(dlg));
  $('.dialog-close', dlg).addEventListener('click', () => closeOverlay(dlg));
  const escFn = (e) => { if (e.key === 'Escape') { closeOverlay(dlg); document.removeEventListener('keydown', escFn); } };
  document.addEventListener('keydown', escFn);
  return { dlg, close: () => closeOverlay(dlg) };
}
function confirmDialog(title, desc, actionLabel, fn, destructive = true) {
  const { dlg, close } = openDialog({
    title,
    desc: esc(desc),
    footer: `<button class="btn btn-outline" data-a="no">Cancel</button>
             <button class="btn ${destructive ? 'btn-destructive' : 'btn-primary'}" data-a="yes">${esc(actionLabel)}</button>`,
  });
  $('[data-a="no"]', dlg).addEventListener('click', close);
  $('[data-a="yes"]', dlg).addEventListener('click', async () => {
    try { await fn(); close(); } catch (e) { toast('Failed', e.message, 'err'); }
  });
}
/* ---------- sheet (right panel) ---------- */
function openSheet({ title, sub = '', body }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  const sh = document.createElement('div');
  sh.className = 'sheet';
  sh.innerHTML = `<div class="sheet-header"><div><div class="dialog-title">${esc(title)}</div>${sub ? `<div class="dialog-desc">${esc(sub)}</div>` : ''}</div>
    <button class="btn btn-ghost btn-icon btn-sm" aria-label="Close">${icon('x')}</button></div>
    <div class="sheet-body">${body}</div>`;
  sh.__overlay = ov;
  $('#overlayRoot').append(ov, sh);
  ov.addEventListener('click', () => closeOverlay(sh));
  $('.btn', sh).addEventListener('click', () => closeOverlay(sh));
  return sh;
}

/* ---------- popover dropdown (avatar / row actions) ---------- */
function toggleDropdown(anchor, items) {
  const existing = $('#popDrop');
  if (existing) { existing.remove(); return; }
  const d = document.createElement('div');
  d.className = 'dropdown';
  d.id = 'popDrop';
  d.style.top = '100%';
  d.style.right = '0';
  d.style.marginTop = '.4rem';
  d.innerHTML = items.map((it) => it.sep ? '<div class="dropdown-sep"></div>' :
    `<button class="dropdown-item" data-k="${it.key}">${icon(it.icon)}${esc(it.label)}</button>`).join('');
  anchor.parentElement.appendChild(d);
  d.addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (!k) return;
    d.remove();
    items.find((i) => i.key === k)?.run?.();
  });
  setTimeout(() => document.addEventListener('click', function h(e) {
    if (!d.contains(e.target)) { d.remove(); document.removeEventListener('click', h); }
  }), 0);
}

/* ---------- command palette (Ctrl+K) ---------- */
function cmdItems() {
  const pages = [
    { group: 'Navigate', icon: 'dashboard', label: 'Overview', hint: '#/', run: () => go('#/') },
    { group: 'Navigate', icon: 'clipboard', label: 'Approvals queue (all clients)', hint: '#/approvals', run: () => go('#/approvals') },
    { group: 'Navigate', icon: 'rotate', label: 'Runs (all clients)', hint: '#/runs', run: () => go('#/runs') },
    { group: 'Navigate', icon: 'activity', label: 'Agent log (all clients)', hint: '#/log', run: () => go('#/log') },
    { group: 'Navigate', icon: 'creditcard', label: 'Billing', hint: '#/billing', run: () => go('#/billing') },
    { group: 'Navigate', icon: 'userplus', label: 'Connect a client', hint: '#/onboarding', run: () => go('#/onboarding') },
    { group: 'Actions', icon: 'sun', label: 'Toggle theme', hint: 'light/dark', run: cycleTheme },
    { group: 'Navigate', icon: 'inbox', label: 'Access requests', hint: '#/requests', run: () => go('#/requests') },
    ...(demoMode() ? [{ group: 'Actions', icon: 'plus', label: 'Seed demo pilot client', hint: 'demo', run: () => seedDemo() }] : []),
  ];
  const clients = state.clients.map((c) => ({
    group: 'Clients', icon: 'users', label: c.name, hint: c.plan,
    run: () => go(`#/client/${c.id}/overview`),
  }));
  const runs = state.clients.flatMap((c) => [
    { group: 'Run agents', icon: 'play', label: `Weekly cycle — ${c.name}`, hint: c.plan, run: () => triggerRun(c.id, 'full') },
    { group: 'Run agents', icon: 'filetext', label: `Draft content — ${c.name}`, hint: 'content', run: () => triggerRun(c.id, 'content') },
    { group: 'Run agents', icon: 'trendup', label: `Generate report — ${c.name}`, hint: 'report', run: () => triggerRun(c.id, 'report') },
  ]);
  return [...pages, ...clients, ...runs];
}
function openCmdk() {
  if ($('#cmdk')) return;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  const box = document.createElement('div');
  box.className = 'cmdk';
  box.id = 'cmdk';
  box.innerHTML = `<input class="cmdk-input" placeholder="Type a command or search clients…" aria-label="Command input"><div class="cmdk-list"></div>`;
  box.__overlay = ov;
  $('#overlayRoot').append(ov, box);
  const input = $('.cmdk-input', box);
  const list = $('.cmdk-list', box);
  const render = (q) => {
    const items = cmdItems().filter((i) => (i.label + ' ' + i.group).toLowerCase().includes(q.toLowerCase()));
    list.__items = items;
    list.innerHTML = items.length
      ? items.map((i) => `<button class="cmdk-item" data-label="${esc(i.label)}">${icon(i.icon)}<span>${esc(i.label)}</span><span class="cmdk-hint">${esc(i.hint ?? '')}</span></button>`).join('')
      : '<div class="cmdk-empty">No matches.</div>';
    $$('.cmdk-item', list).forEach((b) => b.addEventListener('click', () => {
      items.find((it) => it.label === b.dataset.label)?.run();
      kill();
    }));
  };
  const kill = () => { closeOverlay(box); document.removeEventListener('keydown', keys); };
  const keys = (e) => { if (e.key === 'Escape') kill(); };
  document.addEventListener('keydown', keys);
  input.addEventListener('input', () => render(input.value));
  input.addEventListener('keydown', (e) => {
    const items = list.__items ?? [];
    const sel = $('.cmdk-item.sel', list);
    let idx = sel ? $$('.cmdk-item', list).indexOf(sel) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
      $$('.cmdk-item', list).forEach((b, i) => b.classList.toggle('sel', i === idx));
      $$('.cmdk-item', list)[idx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      const target = sel || $$('.cmdk-item', list)[0];
      if (target) { items.find((it) => it.label === target.dataset.label)?.run(); kill(); }
    }
  });
  render('');
  input.focus();
}

/* ---------- router & shell ---------- */
const go = (hash) => { location.hash = hash; };
const routeParts = () => (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);

function setCrumb(parts) {
  $('#crumb').innerHTML = parts.map((p, i) =>
    i === parts.length - 1 ? `<b>${esc(p.label)}</b>` : `${esc(p.label)} ${icon('chevright')}`).join('');
}
function renderSideNav() {
  const d = state.dash ?? {};
  $('#sideNav').innerHTML = `
    <div class="nav-label">Agency</div>
    <button class="nav-item" data-nav="#/">${icon('dashboard')}Overview</button>
    <div class="nav-label">Operations</div>
    <button class="nav-item" data-nav="#/approvals">${icon('clipboard')}Approvals queue${d.pending_approvals ? `<span class="count hot">${d.pending_approvals}</span>` : ''}</button>
    <button class="nav-item" data-nav="#/runs">${icon('rotate')}Runs</button>
    <button class="nav-item" data-nav="#/log">${icon('activity')}Agent log</button>
    <button class="nav-item" data-nav="#/alerts">${icon('alert')}Alerts${state.openAlerts ? `<span class="count hot">${state.openAlerts}</span>` : ''}</button>
    <div class="nav-label">SEO</div>
    <button class="nav-item" data-nav="#/seo">${icon('gauge')}SEO tools</button>
    <div class="nav-label">Clients</div>
    <div id="sideClients"></div>
    <button class="nav-item" data-nav="#/onboarding">${icon('userplus')}Connect a client</button>
    <div class="nav-label">Business</div>
    <button class="nav-item" data-nav="#/requests">${icon('inbox')}Access requests${state.newRequests ? `<span class="count hot">${state.newRequests}</span>` : ''}</button>
    ${isAdmin() ? `<button class="nav-item" data-nav="#/team">${icon('users')}Team &amp; logins</button>` : ''}
    <button class="nav-item" data-nav="#/billing">${icon('creditcard')}Billing</button>`;
  $$('#sideNav [data-nav]').forEach((b) => b.addEventListener('click', () => {
    go(b.dataset.nav);
    $('#sidebar').classList.remove('open');
  }));
  renderSideClients();
}
function renderSideClients() {
  const box = $('#sideClients');
  if (!box) return;
  box.innerHTML = state.clients.slice(0, 8).map((c) =>
    `<button class="nav-item" data-nav="#/client/${c.id}/overview">${icon('globe')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</span></button>`).join('');
  if (state.clients.length > 8) {
    box.innerHTML += `<button class="nav-item" data-nav="#/">${icon('dots')}All clients</button>`;
  }
  $$('#sideClients [data-nav]').forEach((b) => b.addEventListener('click', () => {
    go(b.dataset.nav);
    $('#sidebar').classList.remove('open');
  }));
}
function renderPendingCount() {
  const n = state.dash?.pending_approvals ?? 0;
  const btn = $$('#sideNav [data-nav="#/approvals"]')[0];
  if (!btn) return;
  const existing = $('.count', btn);
  if (existing) existing.remove();
  if (n) btn.insertAdjacentHTML('beforeend', `<span class="count hot">${n}</span>`);
}
function highlightNav(hash) {
  $$('#sideNav [data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === hash));
}
async function render() {
  // Each render draws into its own view. If the person moves on before a slow page
  // finishes loading, that page writes into a detached view, never over the new one.
  const el = document.createElement('div');
  el.className = 'view';
  $('#content').replaceChildren(el);
  if (isClientUser()) return renderPortal(el).catch((e) => showLoadError(el, e));
  const parts = routeParts();
  const hash = location.hash || '#/';
  highlightNav(parts.length === 0 ? '#/' : '#/' + parts[0]);
  try {
    if (!parts.length) return await renderOverview(el);
    if (parts[0] === 'approvals') return await renderGlobalApprovals(el);
    if (parts[0] === 'runs') return await renderGlobalRuns(el);
    if (parts[0] === 'log') return await renderGlobalLog(el);
    if (parts[0] === 'billing') return await renderBilling(el);
    if (parts[0] === 'alerts') return await renderAlerts(el);
    if (parts[0] === 'team') return await renderTeam(el);
    if (parts[0] === 'requests') return await renderRequests(el);
    if (parts[0] === 'seo') return await renderSeoTools(el, parts[1], parts[2]);
    if (parts[0] === 'portal-preview' && state.preview) return await renderPortal(el, state.preview);
    if (parts[0] === 'onboarding') return renderOnboarding(el);
    if (parts[0] === 'client' && parts[1]) return await renderClient(el, parts[1], parts[2] || 'overview');
    return await renderOverview(el);
  } catch (e) {
    showLoadError(el, e);
  }
}
function showLoadError(el, e) {
  el.innerHTML = `<div class="alert alert-destructive"><div class="alert-title">This page didn't load</div>
    <div class="alert-desc">${esc(e?.message || e || 'Unknown error')}</div>
    <button class="btn btn-outline btn-sm" data-retry style="margin-top:.75rem">${icon('rotate')}Try again</button></div>`;
  $('[data-retry]', el)?.addEventListener('click', render);
}

/* ---------- shared actions ---------- */
async function seedDemo() {
  try {
    const r = await api('/api/admin/bootstrap', { method: 'POST', body: { demo: true } });
    toast(r.seeded ? 'Demo pilot seeded' : 'Demo already exists');
    state.clientsLoaded = false;
    await loadClients(true);
    render();
  } catch (e) { toast('Seed failed', e.message, 'err'); }
}
async function triggerRun(clientId, type) {
  try {
    await api(`/api/clients/${clientId}/runs`, { method: 'POST', body: { type } });
    const c = state.clients.find((x) => x.id === clientId);
    toast(`Run started — ${type}`, `${c?.name ?? 'Client'} · watch the Runs tab`);
    renderPendingCount();
  } catch (e) { toast('Could not start run', e.message, 'err'); }
}

/* ---------- login gate ---------- */
function shellHidden(hidden) {
  $('#sidebar').style.display = hidden ? 'none' : '';
  $('.topbar').style.visibility = hidden ? 'hidden' : '';
  document.body.classList.toggle('auth-screen', hidden);
}
function showLogin(err) {
  const el = $('#content');
  if (!el) return;
  shellHidden(true);
  el.innerHTML = `
    <div style="max-width:26rem;margin:8vh auto 0">
      <a href="/" class="hint" style="display:inline-flex;align-items:center;gap:.35rem;margin-bottom:1rem;text-decoration:none">← Back to home</a>
      <div class="card card-pad">
        <div class="card-header" style="padding:0">
          <span class="logo-mark" id="logoMark2">${icon('sparkles')}</span>
          <div class="card-title" style="margin-top:.75rem;font-size:1.25rem">Welcome back</div>
          <div class="card-desc">Sign in to SEO Pilot with your work email.</div>
        </div>
        <div class="card-content" style="padding:.75rem 0 0">
          <label class="label" for="lgEmail">Email</label>
          <input class="input" id="lgEmail" type="email" autocomplete="username">
          <label class="label" for="lgPass" style="margin-top:.75rem">Password</label>
          <input class="input" id="lgPass" type="password" autocomplete="current-password">
          <div id="tokErr" class="hint" style="color:var(--destructive)">${esc(err ?? '')}</div>
        </div>
        <div class="card-footer" style="padding:1rem 0 0;flex-direction:column;gap:.75rem;align-items:stretch">
          <button class="btn btn-primary" id="lgGo" style="width:100%">Sign in ${icon('chevright')}</button>
          <p class="hint" style="text-align:center;margin:0">New here? <a href="/#request-access">Request access</a></p>
          <details><summary class="hint" style="cursor:pointer">First setup: sign in with the admin token</summary>
            <p class="hint">Only for the very first sign-in, before any team login exists. Paste the <span class="mono">ADMIN_TOKEN</span> secret, then create your own login under Team &amp; logins.</p>
            <input class="input" id="tok" type="password" placeholder="ADMIN_TOKEN" autocomplete="off">
            <button class="btn btn-outline btn-sm" id="tokGo" style="margin-top:.5rem">Use admin token</button>
          </details>
        </div>
      </div>
    </div>`;
  const fail = (m) => { $('#tokErr').textContent = m; };
  const tryLogin = async () => {
    const email = $('#lgEmail').value.trim(); const password = $('#lgPass').value;
    if (!email || !password) return fail('Enter your email and password.');
    $('#lgGo').disabled = true;
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { fail(data.error || 'Sign-in failed.'); return; }
      TOKEN = ''; localStorage.removeItem(TOKEN_KEY);
      await boot();
    } catch (e) { fail(String(e.message || e)); } finally { $('#lgGo') && ($('#lgGo').disabled = false); }
  };
  const tryToken = async () => {
    const t = $('#tok').value.trim();
    const res = await fetch('/api/auth/me', { headers: { authorization: `Bearer ${t}` } });
    if (!res.ok) return fail('Token rejected.');
    TOKEN = t; localStorage.setItem(TOKEN_KEY, t);
    await boot();
  };
  $('#lgGo').addEventListener('click', tryLogin);
  $('#lgPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryLogin(); });
  $('#tokGo').addEventListener('click', tryToken);
  $('#lgEmail').focus();
}
function showPasswordChange(forced) {
  const { dlg, close } = openDialog({
    title: forced ? 'Choose your own password' : 'Change password',
    desc: forced ? 'You signed in with a temporary password. Pick a new one to continue.' : 'This signs you out on your other devices.',
    body: `<label class="label">Current password</label><input class="input" id="pwCur" type="password" autocomplete="current-password">
      <label class="label" style="margin-top:.75rem">New password (at least 12 characters)</label><input class="input" id="pwNew" type="password" autocomplete="new-password">
      <div class="hint" id="pwErr" style="color:var(--destructive)"></div>`,
    footer: `<button class="btn btn-primary" id="pwGo">Save password</button>`,
  });
  if (forced) $('.dialog-close', dlg).remove();
  $('#pwGo', dlg).addEventListener('click', async () => {
    try {
      await api('/api/auth/password', { method: 'POST', body: { current_password: $('#pwCur', dlg).value, new_password: $('#pwNew', dlg).value } });
      close(); toast('Password saved');
      if (forced) boot();
    } catch (e) { $('#pwErr', dlg).textContent = e.message; }
  });
}
async function signOut() {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: TOKEN ? { authorization: `Bearer ${TOKEN}` } : {} }).catch(() => {});
  localStorage.removeItem(TOKEN_KEY); TOKEN = ''; state.me = null; state.clientsLoaded = false;
  showLogin();
}
/* ---------- Overview page ---------- */
function kpi(label, value, sub, iconName, cls = '') {
  return `<div class="card kpi"><div class="card-content">
    <div class="kpi-top"><span class="kpi-label">${esc(label)}</span><span class="kpi-icon ${cls}">${icon(iconName)}</span></div>
    <div class="kpi-value">${value}</div>
    <div class="kpi-sub">${sub}</div>
  </div></div>`;
}
function spendPct(spent, cap) {
  const pct = cap ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
  const cls = pct > 90 ? 'danger' : pct > 65 ? 'warn' : '';
  return `<div class="progress" style="margin-top:.4rem"><span class="${cls}" style="width:${pct}%"></span></div>`;
}

async function renderOverview(el) {
  el.innerHTML = skCards() + skRows();
  setCrumb([{ label: 'Overview' }]);
  await loadClients();
  const d = state.dash;
  const clients = state.clients;
  const totalCap = clients.reduce((a, c) => a + Number(c.ai_cap_monthly || 0), 0);
  const monthSpend = d.month_ai_spend_paise;
  el.innerHTML = `
    <div class="page-head">
      <div><div class="page-title">Overview</div>
        <div class="page-desc">Agents draft, you choose what goes live, and every change is logged with undo.</div></div>
      <div class="page-actions">
        ${demoMode() ? `<button class="btn btn-ghost btn-outline" id="seedBtn">${icon('database')}Seed demo</button>` : ''}
        <button class="btn btn-primary" onclick="go('#/onboarding')">${icon('userplus')}Connect a client</button>
      </div>
    </div>
    <div class="kpis">
      ${kpi('Monthly recurring revenue', inr(d.mrr_paise), `${d.clients} active client${d.clients === 1 ? '' : 's'}`, 'dollar')}
      ${kpi('AI spend this month', inr(monthSpend), totalCap ? `of ${inr(totalCap)} combined caps` : 'no caps set', 'sparkles')}
      ${kpi('Approvals waiting', String(d.pending_approvals), d.pending_approvals ? 'clear the queue before Monday' : 'queue is clear', 'clipboard', d.pending_approvals ? 'hot' : '')}
      ${kpi('Failed runs · 7d', String(d.failed_runs_7d), `${d.alerts_7d} alert${d.alerts_7d === 1 ? '' : 's'} / paused`, 'alert', d.failed_runs_7d ? 'bad' : '')}
    </div>
    <div class="card">
      <div class="table-wrap" style="border:0;border-radius:0">
        <div class="table-toolbar">
          <input class="input" id="clSearch" placeholder="Filter clients…">
          <select class="select" id="clPlan"><option value="">All plans</option>${['starter', 'growth', 'scale'].map((p) => `<option>${p}</option>`).join('')}</select>
          <span class="table-count" id="clCount"></span>
        </div>
        <table class="table">
          <thead><tr><th>Client</th><th>Plan</th><th>Approvals</th><th>AI spend / cap</th><th>GSC clicks 28d</th><th>Health</th><th></th></tr></thead>
          <tbody id="clRows"></tbody>
        </table>
      </div>
    </div>`;
  const drawRows = () => {
    const q = ($('#clSearch').value || '').toLowerCase();
    const plan = $('#clPlan').value;
    const rows = clients.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!plan || c.plan === plan));
    $('#clCount').textContent = `${rows.length} of ${clients.length}`;
    $('#clRows').innerHTML = rows.map((c) => `
      <tr class="click" data-nav="#/client/${esc(c.id)}/overview">
        <td><div class="cell-main"><span class="avatar">${esc(initials(c.name))}</span>
          <div><div style="font-weight:600">${esc(c.name)}${c.kill_switch ? ' <span class="badge destructive">KILL</span>' : ''}</div>
          <div class="cell-sub mono">${esc(c.wp_url || 'no site connected')}</div></div></div></td>
        <td>${planBadge(c.plan)}</td>
        <td>${c.pending_approvals ? `<span class="badge warning">${c.pending_approvals}</span>` : '<span class="badge secondary">0</span>'}</td>
        <td style="min-width:10rem"><div class="tabular" style="font-size:.8125rem">${inr(c.month_spend)} <span class="text-muted">/ ${inr(c.ai_cap_monthly)}</span></div>${spendPct(c.month_spend, c.ai_cap_monthly)}</td>
        <td class="tabular">${c.gsc_clicks == null ? '<span class="text-muted">— baseline first</span>' : c.gsc_clicks}</td>
        <td>${healthBadge(c.health)}</td>
        <td style="width:2.5rem">${icon('chevright', '')}</td>
      </tr>`).join('') || `<tr><td colspan="7">${clients.length
        ? emptyState('inbox', 'No clients match', 'Adjust the filters to see more clients.')
        : emptyState('userplus', 'Connect your first client', 'Add a WordPress site, then set its brand voice and global prompt. The first weekly run starts on the next Monday.', `<button class="btn btn-primary btn-sm" onclick="go('#/onboarding')">${icon('userplus')}Connect a client</button>`)}</td></tr>`;
    $$('#clRows [data-nav]').forEach((r) => r.addEventListener('click', () => go(r.dataset.nav)));
  };
  $('#clSearch').addEventListener('input', drawRows);
  $('#clPlan').addEventListener('change', drawRows);
  $('#seedBtn')?.addEventListener('click', seedDemo);
  drawRows();
}
/* ---------- Client detail ---------- */
const CLIENT_TABS = [['overview', 'Overview', 'dashboard'], ['seo', 'SEO health', 'gauge'], ['analytics', 'Analytics', 'chart'], ['skills', 'Skills', 'sparkles'], ['playground', 'Playground', 'message'], ['approvals', 'Approvals', 'clipboard'], ['changes', 'Changes', 'rotate'], ['automation', 'Automation', 'clock'], ['roundups', 'Roundups', 'filetext'], ['log', 'Agent log', 'activity'], ['runs', 'Runs', 'play'], ['voice', 'Brand voice', 'mic'], ['access', 'Client access', 'users'], ['settings', 'Settings', 'sliders']];

async function renderClient(el, id, tab) {
  el.innerHTML = skCards(3) + skRows(4);
  const d = await api(`/api/clients/${id}`);
  const c = d.client;
  const client = state.clients.find((x) => x.id === id);
  if (client && d.counts) client.pending_approvals = d.counts.pending;
  setCrumb([{ label: 'Clients' }, { label: c.name }]);
  const tabs = CLIENT_TABS.map(([t, label, ic]) =>
    `<button class="tabs-trigger ${t === tab ? 'active' : ''}" data-tab="${t}">${icon(ic)}${label}${t === 'approvals' && d.counts?.pending ? ` <span class="badge warning">${d.counts.pending}</span>` : ''}</button>`).join('');
  el.innerHTML = `
    <button class="back-link" onclick="go('#/')">${icon('back')}All clients</button>
    <div class="page-head">
      <div class="cell-main">
        <span class="avatar avatar-lg">${esc(initials(c.name))}</span>
        <div>
          <div class="page-title" style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap">${esc(c.name)}
            ${planBadge(c.plan)} ${healthBadge(d.site?.health)} ${c.kill_switch ? '<span class="badge destructive">KILL SWITCH ON</span>' : ''}
          </div>
          <div class="page-desc"><span class="mono">${esc(d.site?.wp_url ?? 'No site connected')}</span> · ${inr(c.monthly_fee)} a month · AI spend ${inr(d.month_spend_paise)} of ${inr(c.ai_cap_monthly)} this month</div>
        </div>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary btn-sm" data-run="full">${icon('play')}Run weekly cycle</button>
        <button class="btn btn-outline btn-sm" data-run="content">${icon('filetext')}Draft content</button>
        <button class="btn btn-outline btn-sm" data-run="report">${icon('trendup')}Report</button>
        <button class="btn btn-ghost btn-icon btn-sm" id="clientMore">${icon('dots')}</button>
      </div>
    </div>
    <div class="tabs-list" style="margin-bottom:1rem">${tabs}</div>
    <div id="tabBody"></div>`;
  $$('.tabs-trigger', el).forEach((b) => b.addEventListener('click', () => { go(`#/client/${id}/${b.dataset.tab}`); }));
  $$('[data-run]', el).forEach((b) => b.addEventListener('click', () => triggerRun(id, b.dataset.run)));
  $('#clientMore', el).addEventListener('click', (e) => {
    e.stopPropagation();
    toggleDropdown(e.currentTarget, [
      { key: 'voice', icon: 'mic', label: 'Edit Voice Card', run: () => go(`#/client/${id}/voice`) },
      { key: 'probe', icon: 'shield', label: 'Test WP connection', run: () => probeWp(id) },
      { key: 'settings', icon: 'sliders', label: 'Settings', run: () => go(`#/client/${id}/settings`) },
    ]);
  });
  const body = $('#tabBody', el);
  if (tab === 'approvals') return renderApprovalsTab(body, id);
  if (tab === 'log') return renderLogTab(body, id);
  if (tab === 'runs') return renderRunsTab(body, id);
  if (tab === 'voice') return renderVoiceTab(body, id);
  if (tab === 'settings') return renderSettingsTab(body, id);
  if (tab === 'changes') return renderChangesTab(body, id);
  if (tab === 'automation') return renderAutomationTab(body, id);
  if (tab === 'roundups') return renderRoundupsTab(body, id);
  if (tab === 'access') return renderAccessTab(body, id);
  if (tab === 'seo') return renderSeoHealth(body, seoCtxAgency(id));
  if (tab === 'analytics') return renderAnalyticsPage(body, seoCtxAgency(id));
  if (tab === 'skills') return renderSkillsPage(body, seoCtxAgency(id), { noHead: true });
  if (tab === 'playground') return renderPlayground(body, seoCtxAgency(id), { noHead: true });
  return renderClientOverviewTab(body, id, d);
}

async function probeWp(id) {
  try { const r = await api(`/api/clients/${id}/probe-wp`, { method: 'POST' }); toast(r.ok ? 'WP connected' : 'WP check failed', r.detail, r.ok ? 'ok' : 'err'); }
  catch (e) { toast('Probe failed', e.message, 'err'); }
}
async function renderClientOverviewTab(body, id, d) {
  body.innerHTML = skCards(3);
  const snaps = await api(`/api/clients/${id}/snapshots`).catch(() => ({ snapshots: [] }));
  const baseline = snaps.snapshots.find((s) => s.kind === 'baseline');
  const latest = snaps.snapshots.find((s) => s.kind === 'weekly') ?? baseline;
  const arts = await api(`/api/clients/${id}/artifacts`).catch(() => ({ artifacts: [] }));
  const impDelta = latest && baseline && baseline.impressions ? Math.round(((latest.impressions - baseline.impressions) / baseline.impressions) * 100) : null;
  body.innerHTML = `
    <div class="kpis">
      ${kpi('Impressions · 28d', latest?.impressions ?? '—', `baseline ${baseline?.impressions ?? 'not saved'}`, 'trendup')}
      ${kpi('Clicks · 28d', latest?.clicks ?? '—', `baseline ${baseline?.clicks ?? 'not saved'}`, 'trendup')}
      ${kpi('AI spend this month', inr(d.month_spend_paise), `cap ${inr(d.client.ai_cap_monthly)}`, 'sparkles', d.month_spend_paise > d.client.ai_cap_monthly * 0.8 ? 'hot' : '')}
    </div>
    ${impDelta != null && latest && baseline && latest !== baseline ? `<div class="alert"><div class="alert-title">Impressions ${impDelta >= 0 ? '+' : ''}${impDelta}% versus baseline</div><div class="alert-desc">${impDelta >= 0 ? 'Search impressions are up since the baseline was saved.' : 'Early weeks are often flat while fixes settle in and new posts get indexed.'}</div></div>` : ''}
    <div class="grid-2" style="margin-top:1rem">
      <div class="card"><div class="card-header"><div class="card-title">Work</div><div class="card-desc">Keyword map and content calendar</div></div>
        <div class="card-content" style="padding-top:0">
          ${(arts.artifacts || []).filter((a) => a.type === 'keyword_map' || a.type === 'content_calendar').slice(0, 6).map((a) =>
            `<button class="artifact-link" data-art="${esc(a.id)}">${icon(a.type === 'keyword_map' ? 'database' : 'clock')}${esc(a.title)}<span class="cmdk-hint">${day(a.created_at)}</span></button>`).join('') || `<p class="hint">Nothing yet. The first weekly run makes these.</p>`}
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Proof</div><div class="card-desc">Weekly reports and site audits</div></div>
        <div class="card-content" style="padding-top:0">
          ${(arts.artifacts || []).filter((a) => a.type === 'report' || a.type === 'audit').slice(0, 6).map((a) =>
            `<button class="artifact-link" data-art="${esc(a.id)}">${icon(a.type === 'report' ? 'filetext' : 'shield')}${esc(a.title)}<span class="cmdk-hint">${day(a.created_at)}</span></button>`).join('') || `<p class="hint">No reports yet.</p>`}
        </div></div>
    </div>
    <div id="artView" style="margin-top:1rem"></div>`;
  $$('[data-art]', body).forEach((b) => b.addEventListener('click', async () => {
    const art = await api(`/api/artifacts/${b.dataset.art}`);
    openDialog({ title: art.title, body: `<pre class="mono" style="white-space:pre-wrap;font-size:.8rem">${esc(art.content)}</pre>`, lg: true });
  }));
}
/* ---------- Approvals (client tab + shared actions) ---------- */
const parseJson = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const META_FIELDS = [
  { key: 'title', label: 'Title', min: 30, max: 60, rows: 0 },
  { key: 'description', label: 'Description', min: 120, max: 155, rows: 3 },
  { key: 'focus_keyword', label: 'Focus keyword', rows: 0 },
];
const countLine = (len, f) => `${len} characters · aim for ${f.min} to ${f.max}`;
function counterText(len, f) {
  if (!f.max) return '';
  const ok = len >= f.min && len <= f.max;
  return `<span class="counter ${ok ? '' : 'warn'}" data-count="${f.key}">${countLine(len, f)}</span>`;
}
function nowValue(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  return t ? `<span>${esc(t)}</span>` : '<span class="diff-empty">Not set</span>';
}
function draftEditLink(a, after) {
  const base = typeof a.wp_url === 'string' && /^https?:\/\//i.test(a.wp_url) ? a.wp_url.replace(/\/+$/, '') : '';
  const pid = Number(after.post_id ?? a.post_id);
  if (!base || !Number.isFinite(pid) || pid <= 0) return '';
  return `<a class="btn btn-outline btn-sm" href="${esc(base)}/wp-admin/post.php?post=${pid}&amp;action=edit" target="_blank" rel="noopener">${icon('filetext')}Open draft in WordPress</a>`;
}
/** A small, safe markdown preview: headings, lists and paragraphs. Everything is escaped first. */
function miniMarkdown(md) {
  const out = []; let list = false;
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  for (const raw of String(md).split('\n')) {
    const line = raw.trimEnd();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!li && list) { out.push('</ul>'); list = false; }
    if (h) out.push(`<div class="md-h md-h${h[1].length}">${inline(h[2])}</div>`);
    else if (li) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(li[1])}</li>`); }
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}
function approvalCard(a, { showClient = false } = {}) {
  const after = parseJson(a.after_json) ?? a.after ?? {};
  const before = parseJson(a.before_json) ?? a.before ?? {};
  const isMeta = a.kind === 'meta';
  const clientTag = showClient && a.client_name ? `<a class="badge secondary" href="#/client/${esc(a.client_id)}/approvals">${esc(a.client_name)}</a>` : '';
  const md = String(after.markdown ?? '');
  const isOnpage = a.kind === 'onpage';
  const body = isOnpage ? `
      <ul class="plain-list">${(after.lines ?? []).map((l) => `<li>${esc(l)}</li>`).join('') || '<li>No changes listed.</li>'}</ul>
      ${after.body_editable === false ? `<p class="hint">This page is built with ${esc(after.builder ?? 'a page builder')}, so only its title is changed. Body fixes need to be made in the builder.</p>` : ''}` : isMeta ? `
      <div class="diff-grid">
        <div class="diff-head"></div><div class="diff-head">Now on the site</div><div class="diff-head">Proposed</div>
        ${META_FIELDS.map((f) => {
          const val = String(after[f.key] ?? '');
          const input = f.rows
            ? `<textarea class="textarea" rows="${f.rows}" data-edit="${f.key}" aria-label="Proposed ${f.label.toLowerCase()}">${esc(val)}</textarea>`
            : `<input class="input" data-edit="${f.key}" value="${esc(val)}" aria-label="Proposed ${f.label.toLowerCase()}"${f.key === 'focus_keyword' ? ' placeholder="Optional"' : ''}>`;
          return `<div class="diff-label">${f.label}</div>
            <div class="diff-now" data-k="Now on the site">${nowValue(before[f.key])}</div>
            <div class="diff-next" data-k="Proposed">${input}${counterText(val.length, f)}</div>`;
        }).join('')}
      </div>` : `
      <div class="draft-box">
        ${after.keyword ? `<div class="hint" style="margin:0 0 .5rem">Target keyword: ${esc(after.keyword)}</div>` : ''}
        <div class="draft-text">${md ? miniMarkdown(md.replace(/^\s*#\s+[^\n]*\n/, '').slice(0, 1800)) + (md.length > 1800 ? '<p class="hint">Preview cut short. Open the draft to read all of it.</p>' : '') : '<span class="diff-empty">No preview saved for this draft.</span>'}</div>
      </div>`;
  return `<div class="card approval-card" data-aid="${esc(a.id)}" data-kind="${esc(a.kind)}">
    <div class="approval-head">
      <div class="approval-tags">${clientTag}<span class="badge outline">${isOnpage ? 'On-page fixes' : isMeta ? 'Title and description' : 'New blog post'}</span></div>
      <div class="approval-title">${esc(a.post_title || after.title || 'Untitled page')}</div>
      <div class="hint" style="margin:0">Drafted ${when(a.created_at)}</div>
    </div>
    <div class="approval-body">${body}</div>
    <div class="approval-foot">
      <button class="btn btn-primary btn-sm" data-act="approve">${icon('check')}${isOnpage ? 'Approve and apply' : isMeta ? 'Approve and publish' : 'Publish post'}</button>
      <button class="btn btn-ghost-destructive btn-sm" data-act="reject">${icon('x')}Reject</button>
      ${isMeta || isOnpage ? '' : draftEditLink(a, after)}
      <span class="hint approval-note">${isOnpage ? 'Applying writes these fixes to WordPress. You can undo them from Changes.' : isMeta ? 'Publishing writes this to WordPress and checks that it saved.' : 'Publishing makes the WordPress draft live as it is. Edit it in WordPress first if needed.'}</span>
    </div>
  </div>`;
}

function wireApprovalCard(card, onDone) {
  const id = card.dataset.aid;
  $$('[data-edit]', card).forEach((inp) => inp.addEventListener('input', () => {
    const f = META_FIELDS.find((x) => x.key === inp.dataset.edit);
    const c = card.querySelector(`[data-count="${inp.dataset.edit}"]`);
    if (f && f.max && c) { const len = inp.value.trim().length; c.textContent = countLine(len, f); c.classList.toggle('warn', len < f.min || len > f.max); }
  }));
  card.querySelector('[data-act="approve"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const edits = {};
    $$('[data-edit]', card).forEach((i) => { edits[i.dataset.edit] = i.value.trim(); });
    if (card.dataset.kind === 'meta' && (!edits.title || !edits.description)) {
      toast('Add a title and a description', 'Both are needed before this can go live.', 'err');
      return;
    }
    btn.disabled = true;
    try {
      await api(`/api/approvals/${id}/approve`, { method: 'POST', body: { edits } });
      toast('Published', 'The change is live on WordPress.');
      onDone?.();
    } catch (err) { toast('Publish failed', err.message, 'err'); btn.disabled = false; }
  });
  card.querySelector('[data-act="reject"]').addEventListener('click', () => {
    const { dlg, close } = openDialog({
      title: 'Reject this draft?',
      desc: 'Your reason goes into the agent log, so the next draft can do better.',
      body: `<label class="label" for="rejReason">Reason</label><textarea class="textarea" id="rejReason" placeholder="For example: wrong city name, fix and redraft"></textarea>`,
      footer: `<button class="btn btn-outline" data-a="no">Cancel</button><button class="btn btn-destructive" data-a="yes">Reject draft</button>`,
    });
    $('[data-a="no"]', dlg).addEventListener('click', close);
    $('[data-a="yes"]', dlg).addEventListener('click', async () => {
      try {
        await api(`/api/approvals/${id}/reject`, { method: 'POST', body: { reason: $('#rejReason', dlg).value || 'rejected' } });
        toast('Draft rejected');
        close(); onDone?.();
      } catch (err) { toast('Failed', err.message, 'err'); }
    });
  });
}

async function renderApprovalsTab(body, id) {
  body.innerHTML = skRows(3);
  const { approvals } = await api(`/api/clients/${id}/approvals?status=pending`);
  if (!approvals.length) {
    body.innerHTML = emptyState('clipboard', 'Queue is clear', 'Nothing waiting for approval. Run the weekly cycle to draft more work.',
      `<button class="btn btn-primary btn-sm" onclick="triggerRun('${id}','full')">${icon('play')}Run weekly cycle</button>`);
    return;
  }
  body.innerHTML = `<div class="stack">${approvals.map((a) => approvalCard(a)).join('')}</div>`;
  $$('.approval-card', body).forEach((card) => wireApprovalCard(card, () => render()));
}
/* ---------- Agent log tab ---------- */
function logRow(l, showClient = false) {
  return `<tr>
    <td style="white-space:nowrap" class="text-muted">${when(l.created_at)}</td>
    <td>${agentBadge(l.agent)}${showClient ? `<div class="cell-sub">${esc(l.client_name ?? '')}</div>` : ''}</td>
    <td style="min-width:14rem">${esc(l.action)}</td>
    <td class="text-muted" style="max-width:22rem;min-width:12rem"><span class="mono" style="font-size:.75rem">${l.before_val ? esc(l.before_val) + ' → ' : ''}${esc(l.after_val ?? '')}</span></td>
    <td class="tabular text-muted">${l.cost_paise ? inr(l.cost_paise) : ''}</td>
    <td>${logBadge(l.status)}</td>
  </tr>`;
}

async function renderLogTab(body, id) {
  body.innerHTML = skRows(4);
  const { logs } = await api(`/api/clients/${id}/logs?limit=100`);
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="card">
      <div class="table-wrap" style="border:0;border-radius:0">
        <div class="table-toolbar">
          <select class="select" id="logAgent" style="width:11rem"><option value="">All agents</option>${['auditor', 'strategist', 'meta', 'content', 'reporter', 'you'].map((a) => `<option>${a}</option>`).join('')}</select>
          <span class="table-count">${logs.length} entries</span>
        </div>
        <table class="table"><thead><tr><th>When</th><th>Agent</th><th>Action</th><th>Before → After</th><th>Cost</th><th>Status</th></tr></thead>
        <tbody id="logRows"></tbody></table>
      </div>
    </div>`;
  body.innerHTML = '';
  body.appendChild(wrap);
  const draw = () => {
    const a = $('#logAgent', wrap).value;
    const rows = logs.filter((l) => !a || l.agent === a);
    $('#logRows', wrap).innerHTML = rows.map((l) => logRow(l)).join('') || '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:1.5rem">No entries.</td></tr>';
  };
  $('#logAgent', wrap).addEventListener('change', draw);
  draw();
}

/* ---------- Runs tab ---------- */
async function renderRunsTab(body, id) {
  body.innerHTML = skRows(3);
  const { runs } = await api(`/api/clients/${id}/runs`);
  body.innerHTML = `
    <div class="card">
      <div class="table-wrap" style="border:0;border-radius:0">
      <table class="table">
        <thead><tr><th>Run</th><th>Type</th><th>Status</th><th>AI cost</th><th>Triggered</th><th>Started</th><th>Finished</th><th></th></tr></thead>
        <tbody>${runs.map((r) => `<tr>
          <td class="mono">${esc(r.id.slice(0, 16))}…</td>
          <td><span class="badge outline">${esc(r.type)}</span></td>
          <td>${statusBadge(r.status)}${r.error ? `<div class="cell-sub">${esc(r.error)}</div>` : ''}</td>
          <td class="tabular">${inr(r.cost_paise)}</td>
          <td class="text-muted">${esc(r.triggered_by)}</td>
          <td class="text-muted">${when(r.started_at)}</td>
          <td class="text-muted">${when(r.finished_at)}</td>
          <td><button class="btn btn-outline btn-sm" data-runid="${esc(r.id)}">Steps</button></td>
        </tr>`).join('') || `<tr><td colspan="8">${emptyState('rotate', 'No runs yet', 'Trigger the weekly cycle from the header or the command menu.')}</td></tr>`}</tbody>
      </table></div>
    </div>`;
  $$('[data-runid]', body).forEach((b) => b.addEventListener('click', async () => {
    const d = await api(`/api/runs/${b.dataset.runid}`);
    const steps = d.steps.map((s) => `
      <div class="step ${s.status}">
        <div class="step-dot"></div>
        <div>
          <div class="step-title">${agentBadge(s.agent)} ${s.status === 'done' ? '<span class="badge success">done</span>' : s.status === 'failed' ? '<span class="badge destructive">failed</span>' : `<span class="badge outline">${esc(s.status)}</span>`}</div>
          <div class="step-meta">${esc(s.model ?? 'no model')} · ${s.tokens_in || s.tokens_out ? `${s.tokens_in}→${s.tokens_out} tok · ${inr(s.cost_paise)}` : 'no AI calls'} · ${when(s.created_at)}</div>
          ${s.detail ? `<div class="step-detail mono">${esc(s.detail)}</div>` : ''}
        </div>
      </div>`).join('');
    openSheet({ title: `Run ${d.run.id.slice(0, 18)}…`, sub: `${d.run.type} · ${d.run.status} · ${inr(d.run.cost_paise)}`, body: `<div class="steps">${steps || '<p class="hint">No steps recorded.</p>'}</div>` });
  }));
}
/* ---------- Voice Card tab ---------- */
const VOICE_TEMPLATE = `BRAND VOICE CARD — [Client name]
business: | services: [list] | cities: [list]
audience: | not_audience:
tone: direct, plain, no hype
banned_words: [list] | competitors_never_mention: [list]
claims_never_invent: [prices, testimonials]
proof: [only real facts the client supplied]
good_examples: [3-5] | bad_examples: [2-3]
real_questions: [the questions their customers actually ask]`;

async function renderVoiceTab(body, id) {
  body.innerHTML = skRows(3);
  const { versions, history = [], client_locked: locked } = await api(`/api/clients/${id}/voice`);
  const active = versions.find((v) => v.active) ?? versions[0];
  let card = {};
  try { card = JSON.parse(active?.content ?? '{}'); } catch { card = {}; }
  const lines = (a) => esc((Array.isArray(a) ? a : []).join('\n'));
  const listField = (key, label, hint) => `<div><label class="label" for="vc_${key}">${label}</label><textarea class="textarea" id="vc_${key}" rows="3" placeholder="${esc(hint)}">${lines(card[key])}</textarea></div>`;
  body.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card-header"><div class="card-title">Global prompt</div>
        <div class="card-desc">Standing instructions for this client. Every AI task follows them: titles, descriptions, posts and reports. The built-in SEO rules still apply, such as title length and never inventing prices.</div></div>
      <div class="card-content">
        <textarea class="textarea" id="vc_global_prompt" rows="7" maxlength="4000" placeholder="For example: Write in a warm, expert tone for factory owners. Say &quot;genset&quot;, not &quot;generator&quot;. Use Indian English spelling. Mention our 24-hour service line only where it fits. Never compare us with competitors.">${esc(card.global_prompt ?? '')}</textarea>
        <div class="hint"><span id="vcCount">0</span> / 4000 characters. Clients don't see this prompt, the competitor list or the claims list, and can't change them. This prompt outranks the client's own instructions.</div>
      </div>
    </div>
    <div class="card" style="margin-bottom:1rem"><div class="card-content row" style="justify-content:space-between;gap:1rem;flex-wrap:wrap;padding-top:1rem">
      <div><div class="card-title">Client editing</div><div class="hint" style="margin:.2rem 0 0">The client's account owner can edit tone, audience, words and their own instructions in their portal. Viewers can only read them.</div></div>
      <label class="switch-row"><input type="checkbox" id="vcLock" ${locked ? 'checked' : ''}><span>Lock client editing</span></label>
    </div></div>
    <div class="grid-main">
      <div class="card">
        <div class="card-header"><div class="card-title">Brand voice, version ${active?.version ?? 0}</div>
        <div class="card-desc">Saving makes a new version. Future runs use it; past runs keep the version they used. One item per line in the lists.</div></div>
        <div class="card-content" style="display:grid;gap:.75rem">
          <div><label class="label" for="vc_business">Business and what it does</label><input class="input" id="vc_business" value="${esc(card.business ?? '')}"></div>
          <div class="grid-2" style="gap:.75rem">${listField('services', 'Services', 'One per line')}${listField('cities', 'Cities served', 'One per line')}</div>
          <div><label class="label" for="vc_audience">Audience</label><input class="input" id="vc_audience" value="${esc(card.audience ?? '')}"></div>
          <div><label class="label" for="vc_not_audience">Not for</label><input class="input" id="vc_not_audience" value="${esc(card.not_audience ?? '')}"></div>
          <div><label class="label" for="vc_tone">Tone</label><input class="input" id="vc_tone" value="${esc(card.tone ?? '')}" placeholder="direct, plain, no hype"></div>
          <div><label class="label" for="vc_client_prompt">Client's own instructions</label><textarea class="textarea" id="vc_client_prompt" rows="4" maxlength="2000" placeholder="Written by the client in their portal. Your prompt above outranks it.">${esc(card.client_prompt ?? '')}</textarea></div>
          <div class="grid-2" style="gap:.75rem">${listField('words_to_use', 'Words and phrases to use', 'One per line')}${listField('banned_words', 'Words never to use', 'One per line')}</div>
          ${listField('competitors_never_mention', 'Competitors never to name (agency only)', 'One per line')}
          <div class="grid-2" style="gap:.75rem">${listField('claims_never_invent', 'Claims never to invent', 'prices, testimonials…')}${listField('proof', 'Real proof the client gave', 'Serving since 1998…')}</div>
          <div class="grid-2" style="gap:.75rem">${listField('good_examples', 'Good copy examples', 'One per line')}${listField('bad_examples', 'Copy to avoid', 'One per line')}</div>
          ${listField('real_questions', 'Real customer questions', 'One per line')}
          <div class="row" style="margin-top:.25rem">
            <button class="btn btn-primary btn-sm" id="voiceSave">${icon('check')}Save as new version</button>
            <span class="hint" id="voiceErr" style="color:var(--destructive)"></span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><div class="card-title">Edit history</div><div class="card-desc">Who changed what, newest first. Every version is kept.</div></div>
        <div class="card-content" style="padding-top:0">
          ${history.length ? voiceHistoryHtml(history, true) : versions.map((v) => `<div class="artifact-link" style="cursor:default">${icon('mic')}<span>v${v.version} ${v.active ? '<span class="badge success">active</span>' : ''}</span><span class="cmdk-hint">${when(v.created_at)} · ${esc(v.created_by)}</span></div>`).join('') || emptyState('mic', 'No versions yet', 'Save the card to create the first version.')}
        </div>
      </div>
    </div>`;
  const gp = $('#vc_global_prompt');
  const count = () => { $('#vcCount').textContent = String(gp.value.length); };
  gp.addEventListener('input', count); count();
  $('#vcLock').addEventListener('change', async (e) => {
    const on = e.currentTarget.checked;
    try {
      await api(`/api/clients/${id}/settings`, { method: 'PUT', body: { client_voice_locked: on } });
      toast(on ? 'Client editing locked' : 'Client editing unlocked', on ? 'The client can still read their brand voice.' : 'The account owner can edit it again.');
    } catch (err) { toast('Not saved', err.message, 'err'); e.currentTarget.checked = !on; }
  });
  $('#voiceSave').addEventListener('click', async () => {
    const list = (k) => $(`#vc_${k}`).value.split('\n').map((x) => x.trim()).filter(Boolean);
    const content = {
      business: $('#vc_business').value, audience: $('#vc_audience').value, not_audience: $('#vc_not_audience').value, tone: $('#vc_tone').value,
      services: list('services'), cities: list('cities'), banned_words: list('banned_words'), competitors_never_mention: list('competitors_never_mention'),
      claims_never_invent: list('claims_never_invent'), proof: list('proof'), good_examples: list('good_examples'), bad_examples: list('bad_examples'),
      real_questions: list('real_questions'), global_prompt: gp.value,
      words_to_use: list('words_to_use'), client_prompt: $('#vc_client_prompt').value,
    };
    $('#voiceSave').disabled = true;
    try {
      await api(`/api/clients/${id}/voice`, { method: 'PUT', body: { content } });
      toast('Brand voice saved', 'Future runs use the new version.');
      renderVoiceTab(body, id);
    } catch (e) { $('#voiceErr').textContent = e.message; $('#voiceSave').disabled = false; }
  });
}
/* ---------- Settings tab ---------- */
async function renderSettingsTab(body, id) {
  body.innerHTML = skRows(2);
  const d = await api(`/api/clients/${id}`);
  const c = d.client;
  body.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><div class="card-title">Plan & caps</div><div class="card-desc">Cap hit = run pauses + you get an alert. No silent overspend, ever.</div></div>
        <div class="card-content">
          <label class="label">Plan</label>
          <select class="select" id="plan">${['starter', 'growth', 'scale'].map((p) => `<option ${c.plan === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
          <label class="label" style="margin-top:.75rem">Monthly fee (₹)</label><input class="input tabular" id="fee" value="${c.monthly_fee / 100}">
          <div class="grid-2" style="gap:.75rem">
            <div><label class="label" style="margin-top:.75rem">AI cap monthly (₹)</label><input class="input tabular" id="capM" value="${c.ai_cap_monthly / 100}"></div>
            <div><label class="label" style="margin-top:.75rem">AI cap daily (₹)</label><input class="input tabular" id="capD" value="${c.ai_cap_daily / 100}"></div>
          </div>
          <div style="margin-top:1rem"><button class="btn btn-primary btn-sm" id="saveBtn">${icon('check')}Save changes</button></div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><div class="card-title">Connection</div><div class="card-desc">Scoped Editor user + application password. No main passwords, ever.</div></div>
        <div class="card-content">
          <dl class="kv">
            <dt>WordPress</dt><dd class="mono">${esc(d.site?.wp_url ?? '—')}</dd>
            <dt>User</dt><dd class="mono">${esc(d.site?.wp_username ?? '—')}</dd>
            <dt>App password</dt><dd class="mono">•••••••• <span class="text-muted">(encrypted AES-GCM, never shown again)</span></dd>
            <dt>GSC</dt><dd class="mono">${esc(d.site?.gsc_property_id ?? 'not connected')}</dd>
            <dt>GA4</dt><dd class="mono">${esc(d.site?.ga4_property_id ?? 'not connected')}</dd>
            <dt>Last WP check</dt><dd>${when(d.site?.last_wp_ok_at)}</dd>
          </dl>
          <div class="row" style="margin-top:1rem">
            <button class="btn btn-outline btn-sm" id="probeBtn">${icon('shield')}Test WP connection</button>
            ${isAdmin() ? `<button class="btn btn-outline btn-sm" id="editSiteBtn">${icon('sliders')}Edit connection</button>` : ''}
            <button class="btn btn-ghost-destructive btn-sm" id="killBtn">${icon('alert')}${c.kill_switch ? 'Turn kill switch OFF' : 'Kill switch'}</button>
          </div>
          <p class="hint">Kill switch stops all queued + future runs for this client instantly — for the day a client says “stop everything.”</p>
        </div>
      </div>
    </div>`;
  $('#saveBtn').addEventListener('click', async () => {
    try {
      await api(`/api/clients/${id}`, { method: 'PATCH', body: {
        plan: $('#plan').value, monthly_fee: Math.round(Number($('#fee').value) * 100),
        ai_cap_monthly: Math.round(Number($('#capM').value) * 100), ai_cap_daily: Math.round(Number($('#capD').value) * 100),
      } });
      toast('Settings saved');
      state.clientsLoaded = false;
      render();
    } catch (e) { toast('Save failed', e.message, 'err'); }
  });
  $('#probeBtn').addEventListener('click', () => probeWp(id));
  $('#editSiteBtn')?.addEventListener('click', () => editSiteDialog(id, d.site));
  $('#killBtn').addEventListener('click', () => {
    confirmDialog(
      c.kill_switch ? 'Turn kill switch OFF?' : 'Engage kill switch?',
      c.kill_switch ? 'Queued and future runs resume on the next cron.' : 'All queued and future runs for this client stop instantly.',
      c.kill_switch ? 'Turn OFF' : 'Engage',
      async () => {
        await api(`/api/clients/${id}/kill-switch`, { method: 'POST', body: { on: !c.kill_switch } });
        toast(c.kill_switch ? 'Kill switch OFF' : 'Kill switch ON', c.kill_switch ? 'Runs will resume on cron.' : 'All runs stopped.');
        render();
      }
    );
  });
}
/* ---------- Global pages (agency-wide) ---------- */
async function renderGlobalApprovals(el) {
  el.innerHTML = skRows(3);
  setCrumb([{ label: 'Operations' }, { label: 'Approvals queue' }]);
  await loadClients();
  const { approvals } = await api('/api/approvals?status=pending');
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Approvals queue</div>
    <div class="page-desc">${approvals.length ? `${approvals.length} draft${approvals.length === 1 ? '' : 's'} waiting across your clients.` : 'Drafts from every client land here.'} Nothing goes live until you approve it.</div></div></div>
    ${approvals.length
      ? `<div class="stack">${approvals.map((a) => approvalCard(a, { showClient: true })).join('')}</div>`
      : emptyState('clipboard', 'Queue is clear', 'No drafts are waiting. New ones arrive after each Monday and Wednesday run, or when you start a run from a client page.')}`;
  $$('.approval-card', el).forEach((card) => wireApprovalCard(card, () => { state.clientsLoaded = false; render(); renderPendingCount(); }));
}

async function renderGlobalRuns(el) {
  el.innerHTML = skRows(4);
  setCrumb([{ label: 'Operations' }, { label: 'Runs' }]);
  const { runs } = await api('/api/runs');
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Runs</div>
    <div class="page-desc">Every scheduled and manual run, step by step. Scheduled runs happen on Monday, Wednesday and Friday.</div></div></div>
    <div class="card"><div class="table-wrap" style="border:0;border-radius:0">
    <table class="table"><thead><tr><th>Client</th><th>Run</th><th>Type</th><th>Status</th><th>AI cost</th><th>Triggered</th><th>Started</th><th></th></tr></thead>
    <tbody>${runs.map((r) => `<tr>
      <td><div class="cell-main"><span class="avatar" style="width:1.75rem;height:1.75rem;font-size:.65rem">${esc(initials(r.client_name))}</span><span style="font-weight:500">${esc(r.client_name)}</span></div></td>
      <td class="mono">${esc(r.id.slice(0, 16))}…</td>
      <td><span class="badge outline">${esc(r.type)}</span></td>
      <td>${statusBadge(r.status)}</td>
      <td class="tabular">${inr(r.cost_paise)}</td>
      <td class="text-muted">${esc(r.triggered_by)}</td>
      <td class="text-muted">${when(r.started_at)}</td>
      <td><button class="btn btn-outline btn-sm" data-runid="${esc(r.id)}">Steps</button></td>
    </tr>`).join('') || `<tr><td colspan="8">${emptyState('rotate', 'No runs yet', 'Trigger one from a client page or the command menu.')}</td></tr>`}</tbody></table></div></div>`;
  wireRunSteps(el);
}
function wireRunSteps(scope) {
  $$('[data-runid]', scope).forEach((b) => b.addEventListener('click', async () => {
    const d = await api(`/api/runs/${b.dataset.runid}`);
    const steps = d.steps.map((s) => `
      <div class="step ${s.status}"><div class="step-dot"></div><div>
        <div class="step-title">${agentBadge(s.agent)} ${s.status === 'done' ? '<span class="badge success">done</span>' : s.status === 'failed' ? '<span class="badge destructive">failed</span>' : `<span class="badge outline">${esc(s.status)}</span>`}</div>
        <div class="step-meta">${esc(s.model ?? 'no model')} · ${s.tokens_in || s.tokens_out ? `${s.tokens_in}→${s.tokens_out} tok · ${inr(s.cost_paise)}` : 'no AI calls'} · ${when(s.created_at)}</div>
        ${s.detail ? `<div class="step-detail mono">${esc(s.detail)}</div>` : ''}
      </div></div>`).join('');
    openSheet({ title: `Run ${d.run.id.slice(0, 18)}…`, sub: `${d.run.type} · ${d.run.status} · ${inr(d.run.cost_paise)}`, body: `<div class="steps">${steps || '<p class="hint">No steps recorded.</p>'}</div>` });
  }));
}

async function renderGlobalLog(el) {
  el.innerHTML = skRows(5);
  setCrumb([{ label: 'Operations' }, { label: 'Agent log' }]);
  const { logs } = await api('/api/logs?limit=150');
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Agent log</div>
    <div class="page-desc">What every agent did, what it cost and who approved it.</div></div></div>
    <div class="card"><div class="table-wrap" style="border:0;border-radius:0">
    <table class="table"><thead><tr><th>When</th><th>Agent and client</th><th>Action</th><th>Before → After</th><th>Cost</th><th>Status</th></tr></thead>
    <tbody>${logs.map((l) => logRow(l, true)).join('') || `<tr><td colspan="6">${emptyState('activity', 'No log entries yet', 'Run an agent cycle and every step will land here.')}</td></tr>`}</tbody></table></div></div>`;
}

async function renderBilling(el) {
  el.innerHTML = skRows(2);
  setCrumb([{ label: 'Business' }, { label: 'Billing' }]);
  const b = await api('/api/billing');
  el.innerHTML = `
    <div class="page-head"><div><div class="page-title">Billing</div>
      <div class="page-desc">One Razorpay subscription per client. What you see here comes straight from Razorpay.</div></div></div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">Subscriptions</div><div class="card-desc">${b.subscriptions.length} linked to Razorpay</div></div>
        <div class="card-content" style="padding-top:0">
          ${b.subscriptions.map((s) => `<div class="artifact-link" style="cursor:default">${icon('creditcard')}<span>${esc(s.client_name)}</span><span class="cmdk-hint mono">${esc(s.razorpay_subscription_id)} · ${esc(s.status)}${s.next_charge_at ? ' · next ' + day(s.next_charge_at) : ''}</span></div>`).join('') || `<p class="hint">No subscriptions yet.</p>`}
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Invoices</div><div class="card-desc">Payments Razorpay reports back. GST invoices come from Razorpay.</div></div>
        <div class="card-content" style="padding-top:0">
          ${b.invoices.map((i) => `<div class="artifact-link" style="cursor:default">${icon('filetext')}<span>${esc(i.client_name)}</span><span class="cmdk-hint tabular">${inr(i.amount)} · ${esc(i.razorpay_payment_id)} · ${day(i.created_at)}</span></div>`).join('') || `<p class="hint">No invoices yet.</p>`}
        </div></div>
    </div>
    <div class="alert" style="margin-top:1rem"><div class="alert-title">Webhook endpoint</div><div class="alert-desc">In the Razorpay dashboard, add this webhook address with your webhook secret: <span class="mono">${esc(location.origin)}/api/webhooks/razorpay</span></div></div>`;
}
function renderOnboarding(el) {
  setCrumb([{ label: 'Clients' }, { label: 'Connect a client' }]);
  el.innerHTML = `
    <div class="page-head"><div><div class="page-title">Connect a client site</div>
      <div class="page-desc">Use a separate Editor login with an application password. It is stored encrypted and you can revoke it any time.</div></div></div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">Site connection</div><div class="card-desc">The app password is encrypted (AES-GCM) and never shown again.</div></div>
        <div class="card-content">
          <label class="label">Client / business name</label><input class="input" id="obName" placeholder="Sharma Power Systems">
          <label class="label" style="margin-top:.6rem">WordPress URL</label><input class="input" id="obUrl" placeholder="https://example.com">
          <label class="label" style="margin-top:.6rem">WP username (scoped Editor)</label><input class="input" id="obUser" placeholder="weexalate-seo">
          <label class="label" style="margin-top:.6rem">Application password</label><input class="input" id="obPass" type="password" placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" autocomplete="off">
          <label class="label" style="margin-top:.6rem">GSC property (optional now)</label><input class="input" id="obGsc" placeholder="sc-domain:example.com">
          <div class="grid-2" style="gap:.75rem;margin-top:.6rem">
            <div><label class="label">Plan</label><select class="select" id="obPlan"><option>starter</option><option selected>growth</option><option>scale</option></select></div>
            <div>${demoMode() ? `<label class="label">&nbsp;</label><label style="display:flex;gap:.45rem;align-items:center;font-size:.8125rem"><input type="checkbox" id="obSkip"> Skip live probe (demo)</label>` : ''}</div>
          </div>
          <div style="margin-top:1rem"><button class="btn btn-primary" id="obBtn">${icon('lock')}Connect & encrypt</button></div>
          <p class="hint" id="obOut" style="margin-top:.6rem"></p>
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">The 7-step routine</div><div class="card-desc">Do this on the 30-minute onboarding call.</div></div>
        <div class="card-content">
          <ol class="steps-list">
            <li><span><b>Create the scoped user</b> — Editor <span class="mono">weexalate-seo</span> in wp-admin (or temp admin, you create it, hand it back).</span></li>
            <li><span><b>Application Password</b> named “WeExalate SEO” — paste URL + user + password here.</span></li>
            <li><span><b>Rank Math Free</b> installed, setup wizard done, GSC + Analytics modules connected.</span></li>
            <li><span><b>Google data by sharing</b> — add your agency account to Search Console + GA4. Never their Gmail.</span></li>
            <li><span><b>Fill the Voice Card together</b> — services, cities, banned words, real proof, good/bad copy.</span></li>
            <li><span><b>Run the baseline audit</b> — save 28-day clicks, impressions, CTR, position. No baseline = no proof later.</span></li>
            <li><span><b>Disconnect is the reverse</b> — revoke the app password, remove access, export logs, delete on request.</span></li>
          </ol>
        </div></div>
    </div>`;
  $('#obBtn').addEventListener('click', async () => {
    const btn = $('#obBtn');
    btn.disabled = true;
    try {
      const r = await api('/api/clients', { method: 'POST', body: {
        name: $('#obName').value.trim(), wp_url: $('#obUrl').value.trim(), wp_username: $('#obUser').value.trim(),
        wp_app_password: $('#obPass').value.trim(), gsc_property_id: $('#obGsc').value.trim() || undefined,
        plan: $('#obPlan').value, skip_probe: $('#obSkip')?.checked === true,
      } });
      $('#obOut').innerHTML = `${r.probe?.ok ? '✓' : '⚠'} Connected — probe: ${esc(r.probe?.detail ?? '')}.`;
      toast('Client connected', r.probe?.ok ? 'Now fill the Voice Card together.' : 'Probe failed — check the site, then fill the Voice Card.');
      state.clientsLoaded = false;
      await loadClients(true);
      go(`#/client/${r.client_id}/voice`);
    } catch (e) { $('#obOut').textContent = e.message; }
    btn.disabled = false;
  });
}
/* ---------- Automation: changes, modes, roundups, access, alerts, team ---------- */
const MODE_LABEL = { off: 'Off', approve: 'Approve first', auto: 'Auto-apply' };
const pct = (n) => (n == null ? '—' : `${n >= 0 ? '+' : ''}${n}%`);
const diffPct = (a, b) => (a ? Math.round(((b - a) / a) * 100) : b ? 100 : 0);

function impactCell(imp) {
  if (!imp) return '<span class="text-muted">measured 28 days after it goes live</span>';
  const c = diffPct(imp.clicks.before, imp.clicks.after);
  return `<span class="${c >= 0 ? '' : 'text-destructive'}">Clicks ${imp.clicks.before} → ${imp.clicks.after} (${pct(c)})</span><br>
    <span class="text-muted">Position ${imp.position.before || '—'} → ${imp.position.after || '—'}</span>`;
}
const changeKind = (k) => (k === 'content' ? 'New post' : k === 'onpage' ? 'On-page fixes' : 'Title and description');
function changeRows(list, { undo = false } = {}) {
  if (!list.length) return emptyState('rotate', 'No changes yet', 'Applied titles, descriptions and posts show up here with their results.');
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Page</th><th>Change</th><th>Status</th><th>Result</th>${undo ? '<th></th>' : ''}</tr></thead><tbody>
    ${list.map((x) => `<tr>
      <td><div style="font-weight:500">${esc(x.post_title)}</div><div class="hint">${changeKind(x.kind)} · ${day(x.published_at || x.created_at)}</div></td>
      <td>${x.kind === 'meta'
        ? `<div class="hint">Before: ${esc(x.before?.title ?? '—')}</div><div>${esc(x.after?.title ?? '')}</div>`
        : x.kind === 'onpage' ? (x.after?.lines ?? []).slice(0, 4).map((l) => `<div class="hint" style="margin:0">${esc(l)}</div>`).join('')
        : esc(x.after?.title ?? x.post_title)}</td>
      <td>${statusBadge(x.status)}${x.applied_by === 'auto-apply' ? ' <span class="badge outline">Auto</span>' : ''}</td>
      <td style="font-size:.8rem">${impactCell(x.impact)}</td>
      ${undo ? `<td>${x.can_undo ? `<button class="btn btn-ghost btn-sm" data-undo="${esc(x.id)}">Undo</button>` : ''}</td>` : ''}
    </tr>`).join('')}</tbody></table></div>`;
}
async function renderChangesTab(body, id) {
  body.innerHTML = skRows(4);
  const r = await api(`/api/clients/${id}/changes`);
  body.innerHTML = `<div class="row" style="margin-bottom:.75rem;justify-content:space-between">
      <p class="hint" style="margin:0">Every change the autopilot made, with Search Console results 28 days later. Undo restores the old title and description, or moves a post back to draft.</p>
      <button class="btn btn-outline btn-sm" id="measureBtn">${icon('trendup')}Measure results now</button></div>
    ${changeRows(r.changes, { undo: true })}`;
  $('#measureBtn', body).addEventListener('click', async () => {
    try { const m = await api(`/api/clients/${id}/changes/measure`, { method: 'POST' }); toast('Results checked', `${m.measured} measured, ${m.skipped} skipped`); renderChangesTab(body, id); }
    catch (e) { toast('Could not measure', e.message, 'err'); }
  });
  $$('[data-undo]', body).forEach((b) => b.addEventListener('click', () => confirmDialog(
    'Undo this change?', 'The old title and description go back on the page (or the post goes back to draft).', 'Undo',
    async () => { await api(`/api/approvals/${b.dataset.undo}/revert`, { method: 'POST' }); toast('Change undone'); renderChangesTab(body, id); }
  )));
}

async function renderAutomationTab(body, id) {
  body.innerHTML = skRows(4);
  const { settings: s, seo_plugin_in_use } = await api(`/api/clients/${id}/settings`);
  const g = await api(`/api/clients/${id}/goals`).catch(() => ({ goals: [] }));
  const ro = !isAdmin();
  const modeSel = (k) => `<select class="select" id="${k}" ${ro ? 'disabled' : ''}>${['off', 'approve', 'auto'].map((m) => `<option value="${m}" ${s[k] === m ? 'selected' : ''}>${MODE_LABEL[m]}</option>`).join('')}</select>`;
  const chk = (k, label) => `<label class="row" style="gap:.5rem;margin-top:.5rem"><input type="checkbox" id="${k}" ${s[k] ? 'checked' : ''} ${ro ? 'disabled' : ''}> ${label}</label>`;
  const num = (k, label, ph = '') => `<div><label class="label" style="margin-top:.75rem">${label}</label><input class="input tabular" id="${k}" value="${s[k] ?? ''}" placeholder="${ph}" ${ro ? 'disabled' : ''}></div>`;
  body.innerHTML = `
    ${ro ? '<div class="alert" style="margin-bottom:1rem"><div class="alert-desc">Only agency admins can change these settings.</div></div>' : ''}
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">How much runs on its own</div>
        <div class="card-desc">Approve first: drafts wait for you. Auto-apply: changes go live right away, logged with one-click undo.</div></div>
        <div class="card-content">
          <label class="label">Titles and meta descriptions</label>${modeSel('meta_mode')}
          <label class="label" style="margin-top:.75rem">New blog posts</label>${modeSel('content_mode')}
          <label class="label" style="margin-top:.75rem">On-page fixes (headings, alt text, intro, internal links)</label>${modeSel('onpage_mode')}
          <p class="hint">Pages built with Elementor and similar builders only get title fixes. Their body is never edited.</p>
          <label class="label" style="margin-top:.75rem">Protected pages (WordPress ids, comma-separated, always wait for approval)</label>
          <input class="input mono" id="protected_post_ids" value="${esc(s.protected_post_ids.join(', '))}" placeholder="e.g. 2, 15" ${ro ? 'disabled' : ''}>
          ${chk('client_can_approve', 'Let the client owner approve or reject in their portal')}
          <label class="label" style="margin-top:.75rem">SEO plugin on the site</label>
          <select class="select" id="seo_plugin" ${ro ? 'disabled' : ''}>${[['auto', 'Detect automatically'], ['rank_math', 'Rank Math'], ['aioseo', 'All in One SEO (free or Pro)']].map(([v, l]) => `<option value="${v}" ${s.seo_plugin === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <p class="hint">In use now: ${seo_plugin_in_use === 'aioseo' ? 'All in One SEO' : 'Rank Math'}${s.seo_plugin === 'auto' && !s.seo_plugin_detected ? ' (not detected yet, run the connection test)' : ''}.</p>
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Schedule, alerts and roundups</div><div class="card-desc">Times are IST.</div></div>
        <div class="card-content">
          ${chk('run_full', 'Monday 9:00 audit and fixes')}
          ${chk('run_content', 'Scheduled blog posts on the days below, at 9:00 (17:00 on Friday)')}
          <div class="row" style="gap:1rem;margin:.4rem 0 0 1.5rem;flex-wrap:wrap" id="postDays">${[['mon', 'Monday'], ['wed', 'Wednesday'], ['fri', 'Friday']].map(([d, l]) => `<label class="row" style="gap:.35rem"><input type="checkbox" value="${d}" ${s.post_days?.includes(d) ? 'checked' : ''} ${ro ? 'disabled' : ''}>${l}</label>`).join('')}
            <label class="row" style="gap:.35rem">Posts each time <select class="select" id="posts_per_run" style="width:auto" ${ro ? 'disabled' : ''}>${[1, 2, 3].map((n) => `<option ${s.posts_per_run === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
          <p class="hint" style="margin-left:1.5rem">Posts follow the blog posts setting: with Approve first they wait for approval, with Auto-apply they go live.</p>
          ${chk('run_report', 'Friday 17:00 report and weekly roundup')}
          <div class="grid-2" style="gap:.75rem">${num('alert_drop_pct', 'Alert when clicks drop by (%)')}${num('stale_approval_days', 'Alert when approvals wait (days)')}</div>
          <label class="label" style="margin-top:.75rem">Email the roundup to (comma-separated)</label>
          <input class="input" id="roundup_emails" value="${esc(s.roundup_emails.join(', '))}" placeholder="owner@client.com" ${ro ? 'disabled' : ''}>
          <p class="hint">Emails go out only once email sending is set up on the server. Until then the roundup stays in the app and the client portal.</p>
        </div></div>
    </div>
    <div class="card" style="margin-top:1rem"><div class="card-header"><div class="card-title">Monthly goals</div><div class="card-desc">Shown to the client as progress bars. Leave blank for no goal.</div></div>
      <div class="card-content"><div class="grid-3" style="gap:.75rem">
        ${num('goal_monthly_clicks', 'Search clicks per 28 days')}${num('goal_monthly_sessions', 'Website visits per 28 days')}${num('goal_monthly_key_events', 'Leads and key actions per 28 days')}
      </div>${goalBars(g.goals)}</div></div>
    ${ro ? '' : `<div style="margin-top:1rem"><button class="btn btn-primary btn-sm" id="saveAuto">${icon('check')}Save automation settings</button></div>`}`;
  $('#saveAuto', body)?.addEventListener('click', async () => {
    const intOrNull = (k) => { const v = $(`#${k}`, body).value.trim(); return v === '' ? null : Number(v); };
    const ids = $('#protected_post_ids', body).value.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
    try {
      await api(`/api/clients/${id}/settings`, { method: 'PUT', body: {
        meta_mode: $('#meta_mode', body).value, content_mode: $('#content_mode', body).value, onpage_mode: $('#onpage_mode', body).value, protected_post_ids: ids,
        post_days: $$('#postDays input[type=checkbox]:checked', body).map((x) => x.value), posts_per_run: Number($('#posts_per_run', body).value),
        client_can_approve: $('#client_can_approve', body).checked, seo_plugin: $('#seo_plugin', body).value,
        run_full: $('#run_full', body).checked, run_content: $('#run_content', body).checked, run_report: $('#run_report', body).checked,
        alert_drop_pct: Number($('#alert_drop_pct', body).value), stale_approval_days: Number($('#stale_approval_days', body).value),
        roundup_emails: $('#roundup_emails', body).value,
        goal_monthly_clicks: intOrNull('goal_monthly_clicks'), goal_monthly_sessions: intOrNull('goal_monthly_sessions'), goal_monthly_key_events: intOrNull('goal_monthly_key_events'),
      } });
      toast('Automation settings saved');
      renderAutomationTab(body, id);
    } catch (e) { toast('Not saved', e.message, 'err'); }
  });
}
function goalBars(goals) {
  if (!goals?.length) return '';
  return `<div style="margin-top:1rem">${goals.map((g) => `<div style="margin-top:.6rem">
    <div class="row" style="justify-content:space-between"><span>${esc(g.label)}</span><span class="tabular">${g.current ?? '—'} / ${g.target}${g.pct != null ? ` (${g.pct}%)` : ''}</span></div>
    <div class="progress" style="margin-top:.3rem"><span style="width:${Math.min(100, g.pct ?? 0)}%"></span></div></div>`).join('')}</div>`;
}

function roundupCard(r) {
  const c = r.content || {};
  return `<div class="card" style="margin-bottom:.75rem"><div class="card-header">
      <div class="card-title">Week of ${esc(c.period?.start ?? r.period_start)} to ${esc(c.period?.end ?? r.period_end)}</div>
      <div class="card-desc">${r.emailed_to ? `Emailed to ${esc(r.emailed_to)}` : r.email_error ? 'Email failed, saved here' : 'Saved in the app'}</div></div>
    <div class="card-content" style="padding-top:0"><ul style="margin:0;padding-left:1.1rem">${(c.highlights || []).map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
    ${c.alerts?.length ? `<p class="hint" style="margin-top:.5rem">Needs attention: ${c.alerts.map((a) => esc(a.message)).join(' ')}</p>` : ''}</div></div>`;
}
async function renderRoundupsTab(body, id) {
  body.innerHTML = skRows(3);
  const r = await api(`/api/clients/${id}/roundups`);
  body.innerHTML = `<div class="row" style="margin-bottom:.75rem;justify-content:space-between">
      <p class="hint" style="margin:0">A short weekly summary for the client: what changed, what waits, traffic and goals. Made every Friday.</p>
      <div class="row"><button class="btn btn-outline btn-sm" id="rdPrev">Preview this week</button><button class="btn btn-primary btn-sm" id="rdMake">Save this week's roundup</button></div></div>
    ${r.roundups.length ? r.roundups.map(roundupCard).join('') : emptyState('filetext', 'No roundups yet', 'The first one is made on Friday, or save one now.')}`;
  $('#rdPrev', body).addEventListener('click', async () => {
    const p = await api(`/api/clients/${id}/roundups/preview`);
    openDialog({ title: 'This week so far', body: roundupCard({ content: p.roundup }) });
  });
  $('#rdMake', body).addEventListener('click', async () => {
    try { const m = await api(`/api/clients/${id}/roundups`, { method: 'POST' }); toast('Roundup saved', m.emailed.length ? `Emailed to ${m.emailed.join(', ')}` : 'Not emailed'); renderRoundupsTab(body, id); }
    catch (e) { toast('Could not save', e.message, 'err'); }
  });
}

function showTempPassword(email, pw) {
  openDialog({
    title: 'Login ready', desc: `Send these to ${esc(email)} yourself. The password is shown only once, and they choose their own when they first sign in.`,
    body: `<dl class="kv"><dt>Email</dt><dd class="mono">${esc(email)}</dd><dt>Temporary password</dt><dd class="mono">${esc(pw)}</dd></dl>
      <button class="btn btn-outline btn-sm" id="cpPw" style="margin-top:.75rem">Copy password</button>`,
  }).dlg.querySelector('#cpPw').addEventListener('click', () => { navigator.clipboard.writeText(pw); toast('Copied'); });
}
const ROLE_LABEL = { agency_admin: 'Agency admin', agency_editor: 'Agency editor', client_owner: 'Client owner', client_viewer: 'Client viewer' };
function usersTable(users, { showClient = true } = {}) {
  if (!users.length) return emptyState('users', 'No logins yet', 'Add one to let someone sign in.');
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Role</th>${showClient ? '<th>Client</th>' : ''}<th>Last sign-in</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td><div style="font-weight:500">${esc(u.name || u.email)}</div><div class="hint">${esc(u.email)}</div></td>
      <td>${ROLE_LABEL[u.role] ?? esc(u.role)}${u.status === 'disabled' ? ' <span class="badge destructive">disabled</span>' : ''}</td>
      ${showClient ? `<td>${esc(u.client_name ?? '')}</td>` : ''}<td>${when(u.last_login_at)}</td>
      <td>${isAdmin() ? `<button class="btn btn-ghost btn-icon btn-sm" data-umenu="${esc(u.id)}">${icon('dots')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function wireUserMenus(scope, users, refresh) {
  $$('[data-umenu]', scope).forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const u = users.find((x) => x.id === b.dataset.umenu);
    toggleDropdown(e.currentTarget, [
      { key: 'reset', icon: 'lock', label: 'Reset password', run: async () => { const r = await api(`/api/users/${u.id}/reset-password`, { method: 'POST' }); showTempPassword(u.email, r.temp_password); } },
      { key: 'toggle', icon: 'shield', label: u.status === 'disabled' ? 'Enable login' : 'Disable login', run: async () => { await api(`/api/users/${u.id}`, { method: 'PATCH', body: { status: u.status === 'disabled' ? 'active' : 'disabled' } }); refresh(); } },
      { sep: true },
      { key: 'del', icon: 'x', label: 'Delete login', run: () => confirmDialog('Delete this login?', `${u.email} can no longer sign in.`, 'Delete', async () => { await api(`/api/users/${u.id}`, { method: 'DELETE' }); refresh(); }) },
    ]);
  }));
}
function addUserDialog({ clientId = null, refresh }) {
  const roles = clientId ? ['client_owner', 'client_viewer'] : ['agency_admin', 'agency_editor', 'client_owner', 'client_viewer'];
  const { dlg, close } = openDialog({
    title: clientId ? 'Add a client login' : 'Add a login',
    body: `<label class="label">Name</label><input class="input" id="nuName">
      <label class="label" style="margin-top:.75rem">Email</label><input class="input" id="nuEmail" type="email">
      <label class="label" style="margin-top:.75rem">Role</label><select class="select" id="nuRole">${roles.map((r) => `<option value="${r}">${ROLE_LABEL[r]}</option>`).join('')}</select>
      ${clientId ? '' : `<div id="nuClientBox" style="display:none"><label class="label" style="margin-top:.75rem">Client</label><select class="select" id="nuClient">${state.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>`}
      <p class="hint">Owners can see everything for their site and add viewers. Viewers can only look.</p><div class="hint" id="nuErr" style="color:var(--destructive)"></div>`,
    footer: `<button class="btn btn-primary" id="nuGo">Create login</button>`,
  });
  const roleSel = $('#nuRole', dlg);
  const syncClient = () => { const box = $('#nuClientBox', dlg); if (box) box.style.display = roleSel.value.startsWith('client') ? '' : 'none'; };
  roleSel.addEventListener('change', syncClient); syncClient();
  $('#nuGo', dlg).addEventListener('click', async () => {
    const role = roleSel.value;
    const email = $('#nuEmail', dlg).value.trim();
    try {
      const r = await api('/api/users', { method: 'POST', body: { name: $('#nuName', dlg).value.trim(), email, role, client_id: role.startsWith('client') ? (clientId ?? $('#nuClient', dlg).value) : undefined } });
      close(); showTempPassword(email, r.temp_password); refresh();
    } catch (e) { $('#nuErr', dlg).textContent = e.message; }
  });
}
async function renderAccessTab(body, id) {
  body.innerHTML = skRows(3);
  const r = await api(`/api/users?client_id=${encodeURIComponent(id)}`).catch((e) => ({ error: e.message }));
  if (r.error) { body.innerHTML = `<div class="alert"><div class="alert-desc">Only agency admins manage logins.</div></div>`; return; }
  body.innerHTML = `<div class="row" style="margin-bottom:.75rem;justify-content:space-between">
      <p class="hint" style="margin:0">Logins for this client's portal. They see only their own site: results, changes, reports and roundups, never costs.</p>
      <div class="row"><button class="btn btn-outline btn-sm" id="prevPortal">Preview their portal</button><button class="btn btn-primary btn-sm" id="addCu">${icon('userplus')}Add client login</button></div></div>
    ${usersTable(r.users, { showClient: false })}`;
  const refresh = () => renderAccessTab(body, id);
  $('#addCu', body).addEventListener('click', () => addUserDialog({ clientId: id, refresh }));
  $('#prevPortal', body).addEventListener('click', () => { state.preview = id; go('#/portal-preview'); });
  wireUserMenus(body, r.users, refresh);
}
async function renderTeam(el) {
  setCrumb([{ label: 'Business' }, { label: 'Team & logins' }]);
  el.innerHTML = skRows(4);
  const r = await api('/api/users');
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Team &amp; logins</div><div class="page-desc">Everyone who can sign in: your team and your clients.</div></div>
      <div class="page-actions"><button class="btn btn-primary btn-sm" id="addU">${icon('userplus')}Add login</button></div></div>
    ${usersTable(r.users)}`;
  const refresh = () => renderTeam(el);
  $('#addU', el).addEventListener('click', () => addUserDialog({ refresh }));
  wireUserMenus(el, r.users, refresh);
}

async function renderAlerts(el) {
  setCrumb([{ label: 'Operations' }, { label: 'Alerts' }]);
  el.innerHTML = skRows(4);
  const showResolved = routeParts()[1] === 'resolved';
  const r = await api(`/api/alerts${showResolved ? '?status=resolved' : ''}`);
  if (!showResolved) state.openAlerts = r.alerts.length;
  const sev = (s) => `<span class="badge ${s === 'critical' ? 'destructive' : s === 'warning' ? 'warning' : 'outline'}">${esc(s)}</span>`;
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Alerts</div><div class="page-desc">Traffic drops, broken connections, failed runs and approvals left waiting. Alerts clear themselves once the problem is fixed.</div></div>
      <div class="page-actions"><button class="btn btn-outline btn-sm" id="alCheck">${icon('rotate')}Check now</button>
      <button class="btn btn-ghost btn-sm" onclick="go('${showResolved ? '#/alerts' : '#/alerts/resolved'}')">${showResolved ? 'Show open' : 'Show resolved'}</button></div></div>
    ${r.alerts.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Client</th><th>Alert</th><th>Since</th><th></th></tr></thead><tbody>
      ${r.alerts.map((a) => `<tr><td><button class="btn btn-ghost btn-sm" onclick="go('#/client/${esc(a.client_id)}/overview')">${esc(a.client_name)}</button></td>
        <td>${sev(a.severity)} ${esc(a.message)}</td><td>${when(a.created_at)}</td>
        <td>${a.status === 'open' ? `<button class="btn btn-ghost btn-sm" data-res="${esc(a.id)}">Mark handled</button>` : when(a.resolved_at)}</td></tr>`).join('')}
    </tbody></table></div>` : emptyState('shield', showResolved ? 'Nothing resolved yet' : 'All clear', showResolved ? '' : 'No open alerts across your clients.')}`;
  $('#alCheck', el).addEventListener('click', async () => { await api('/api/alerts/check', { method: 'POST' }); toast('Checked every client'); renderAlerts(el); renderSideNav(); });
  $$('[data-res]', el).forEach((b) => b.addEventListener('click', async () => { await api(`/api/alerts/${b.dataset.res}/resolve`, { method: 'POST' }); renderAlerts(el); renderSideNav(); }));
}

function editSiteDialog(id, site) {
  const { dlg, close } = openDialog({
    title: 'Edit connection', desc: 'Changing the site address or user needs the application password again. Leave the password blank to keep the saved one.',
    body: `<label class="label">WordPress address</label><input class="input mono" id="esUrl" value="${esc(site?.wp_url ?? '')}">
      <label class="label" style="margin-top:.75rem">WordPress user (Editor)</label><input class="input mono" id="esUser" value="${esc(site?.wp_username ?? '')}">
      <label class="label" style="margin-top:.75rem">Application password</label><input class="input mono" id="esPass" type="password" autocomplete="off" placeholder="leave blank to keep">
      <label class="label" style="margin-top:.75rem">Search Console property</label><input class="input mono" id="esGsc" value="${esc(site?.gsc_property_id ?? '')}" placeholder="sc-domain:example.com">
      <label class="label" style="margin-top:.75rem">GA4 property id (numbers only)</label><input class="input mono" id="esGa4" value="${esc(site?.ga4_property_id ?? '')}" placeholder="123456789">
      <div class="hint" id="esErr" style="color:var(--destructive)"></div>`,
    footer: `<button class="btn btn-primary" id="esGo">Save and test</button>`,
  });
  $('#esGo', dlg).addEventListener('click', async () => {
    const b = { wp_url: $('#esUrl', dlg).value.trim(), wp_username: $('#esUser', dlg).value.trim(), gsc_property_id: $('#esGsc', dlg).value.trim(), ga4_property_id: $('#esGa4', dlg).value.trim() };
    const pw = $('#esPass', dlg).value.trim(); if (pw) b.wp_app_password = pw;
    try {
      const r = await api(`/api/clients/${id}/site`, { method: 'PATCH', body: b });
      close(); toast('Connection saved', r.probe ? (r.probe.ok ? 'WordPress check passed' : `WordPress check failed: ${r.probe.detail}`) : '', r.probe && !r.probe.ok ? 'err' : 'ok');
      render();
    } catch (e) { $('#esErr', dlg).textContent = e.message; }
  });
}

/* ---------- Client portal (client logins, and agency preview) ---------- */
const PORTAL_PAGES = [
  ['', 'Dashboard', 'dashboard', 'Your site'], ['seo', 'SEO health', 'gauge'], ['analytics', 'Analytics', 'chart'],
  ['skills', 'Skills', 'sparkles', 'SEO tools'], ['playground', 'Playground', 'message'],
  ['changes', 'Changes', 'rotate', 'Work'], ['approvals', 'Approvals', 'clipboard'], ['reports', 'Reports', 'filetext'], ['roundups', 'Roundups', 'inbox'],
  ['voice', 'Brand voice', 'mic', 'Account'], ['team', 'Team', 'users'],
];
function portalQ(extra = '') {
  const id = isClientUser() ? '' : state.preview;
  const q = [id ? `client_id=${encodeURIComponent(id)}` : '', extra].filter(Boolean).join('&');
  return q ? `?${q}` : '';
}
function renderPortalNav() {
  $('.search-btn').style.display = 'none';
  $('#sideNav').innerHTML = `<div class="portal-site">${icon('globe')}<span>${esc(state.me?.client?.name ?? 'Your site')}</span></div>
    ${PORTAL_PAGES.filter(([k]) => k !== 'team' || state.me?.role === 'client_owner').map(([k, label, ic, group]) => `${group ? `<div class="nav-label">${group}</div>` : ''}<button class="nav-item" data-nav="#/${k}">${icon(ic)}${label}</button>`).join('')}`;
  $$('#sideNav [data-nav]').forEach((b) => b.addEventListener('click', () => { go(b.dataset.nav); $('#sidebar').classList.remove('open'); }));
}
async function renderPortal(el, previewId) {
  const parts = routeParts();
  const page = previewId ? (parts[1] || '') : (parts[0] || '');
  if (!previewId) highlightNav(`#/${page}`);
  const q = portalQ();
  el.innerHTML = skCards(3) + skRows(3);
  const top = previewId ? `<div class="alert" style="margin-bottom:1rem"><div class="alert-desc">Preview of what this client sees. <button class="btn btn-ghost btn-sm" onclick="go('#/client/${esc(previewId)}/access')">Back</button></div></div>
    <div class="tabs-list" style="margin-bottom:1rem">${PORTAL_PAGES.filter(([k]) => k !== 'team').map(([k, l, ic]) => `<button class="tabs-trigger ${k === page ? 'active' : ''}" onclick="go('#/portal-preview/${k}')">${icon(ic)}${l}</button>`).join('')}</div>` : '';
  const T = seoCtxPortal();
  if (['', 'seo', 'analytics', 'skills', 'playground', 'voice'].includes(page)) {
    let host = el;
    if (previewId) { el.innerHTML = top + '<div id="pvBody"></div>'; host = $('#pvBody', el); }
    if (!previewId) setCrumb([{ label: state.me?.client?.name ?? 'Your site' }, { label: PORTAL_PAGES.find(([k]) => k === page)?.[1] ?? '' }]);
    if (page === 'seo') return renderSeoHealth(host, T);
    if (page === 'analytics') return renderAnalyticsPage(host, T);
    if (page === 'skills') return renderSkillsPage(host, T);
    if (page === 'playground') return renderPlayground(host, T);
    if (page === 'voice') return renderPortalVoice(host, T);
    return renderPortalDashboard(host, T);
  }
  if (page === 'changes') {
    const r = await api(`/api/portal/changes${q}`);
    el.innerHTML = top + `<div class="page-head"><div><div class="page-title">Changes on your site</div><div class="page-desc">What was improved, and how each page did in Google 28 days later.</div></div></div>${changeRows(r.changes)}`;
    return;
  }
  if (page === 'approvals') {
    const [r, perm] = await Promise.all([api(`/api/portal/approvals${q}`), api(`/api/portal/permissions${q}`)]);
    el.innerHTML = top + `<div class="page-head"><div><div class="page-title">Waiting for approval</div><div class="page-desc">${perm.can_approve ? 'You can approve or reject these yourself.' : 'Your agency reviews these before anything goes live.'}</div></div></div>
      ${r.approvals.length ? r.approvals.map((a) => `<div class="card" style="margin-bottom:.75rem"><div class="card-content">
        <div style="font-weight:500">${esc(a.post_title)}</div>
        ${a.kind === 'meta' ? `<div class="hint">Now: ${esc(a.before?.title ?? '—')}</div><div>Proposed: ${esc(a.after?.title ?? '')}</div><div class="hint">${esc(a.after?.description ?? '')}</div>`
          : a.kind === 'onpage' ? `<div class="hint">On-page fixes</div><ul class="plain-list">${(a.after?.lines ?? []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${a.after?.body_editable === false ? '<div class="hint">Built with a page builder, so only the title changes.</div>' : ''}`
          : `<div>New post draft: ${esc(a.after?.title ?? a.post_title)}</div>`}
        ${perm.can_approve ? `<div class="row" style="margin-top:.75rem"><button class="btn btn-primary btn-sm" data-pa="${esc(a.id)}">Approve</button><button class="btn btn-outline btn-sm" data-pr="${esc(a.id)}">Reject</button></div>` : ''}
      </div></div>`).join('') : emptyState('clipboard', 'Nothing waiting', 'New suggestions show up here.')}`;
    $$('[data-pa]', el).forEach((b) => b.addEventListener('click', async () => { try { await api(`/api/portal/approvals/${b.dataset.pa}/approve`, { method: 'POST' }); toast('Approved and live'); render(); } catch (e) { toast('Failed', e.message, 'err'); } }));
    $$('[data-pr]', el).forEach((b) => b.addEventListener('click', async () => { await api(`/api/portal/approvals/${b.dataset.pr}/reject`, { method: 'POST', body: { reason: 'rejected by client' } }); toast('Rejected'); render(); }));
    return;
  }
  if (page === 'reports') {
    const r = await api(`/api/portal/reports${q}`);
    el.innerHTML = top + `<div class="page-head"><div><div class="page-title">Reports</div></div></div>
      ${r.reports?.length ? r.reports.map((x) => `<div class="card" style="margin-bottom:.75rem"><div class="card-content row" style="justify-content:space-between">
        <div><div style="font-weight:500">${esc(x.title)}</div><div class="hint">${day(x.created_at)}</div></div>
        ${x.has_pdf ? `<a class="btn btn-outline btn-sm" href="/api/portal/reports/${esc(x.id)}/pdf${q}" target="_blank" rel="noopener">Open PDF</a>` : ''}</div></div>`).join('') : emptyState('filetext', 'No reports yet', 'Your first weekly report arrives on Friday.')}`;
    return;
  }
  if (page === 'roundups') {
    const r = await api(`/api/portal/roundups${q}`);
    el.innerHTML = top + `<div class="page-head"><div><div class="page-title">Weekly roundups</div></div></div>${r.roundups.length ? r.roundups.map(roundupCard).join('') : emptyState('inbox', 'No roundups yet', 'Your first one arrives on Friday.')}`;
    return;
  }
  if (page === 'team' && !previewId) {
    const r = await api('/api/portal/users');
    el.innerHTML = `<div class="page-head"><div><div class="page-title">Team</div><div class="page-desc">People who can view this portal.</div></div>
      ${state.me?.role === 'client_owner' ? `<div class="page-actions"><button class="btn btn-primary btn-sm" id="pAdd">${icon('userplus')}Add a viewer</button></div>` : ''}</div>
      ${(r.users || []).map((u) => `<div class="card" style="margin-bottom:.5rem"><div class="card-content row" style="justify-content:space-between"><div><div style="font-weight:500">${esc(u.name || u.email)}</div><div class="hint">${esc(u.email)} · ${ROLE_LABEL[u.role] ?? ''}</div></div>
        ${state.me?.role === 'client_owner' && u.role === 'client_viewer' ? `<button class="btn btn-ghost btn-sm" data-pdel="${esc(u.id)}">Remove</button>` : ''}</div></div>`).join('')}`;
    $('#pAdd', el)?.addEventListener('click', () => {
      const { dlg, close } = openDialog({ title: 'Add a viewer', body: `<label class="label">Name</label><input class="input" id="pvName"><label class="label" style="margin-top:.75rem">Email</label><input class="input" id="pvEmail" type="email"><div class="hint" id="pvErr" style="color:var(--destructive)"></div>`, footer: '<button class="btn btn-primary" id="pvGo">Create login</button>' });
      $('#pvGo', dlg).addEventListener('click', async () => {
        const email = $('#pvEmail', dlg).value.trim();
        try { const x = await api('/api/portal/users', { method: 'POST', body: { name: $('#pvName', dlg).value.trim(), email } }); close(); showTempPassword(email, x.temp_password); render(); }
        catch (e) { $('#pvErr', dlg).textContent = e.message; }
      });
    });
    $$('[data-pdel]', el).forEach((b) => b.addEventListener('click', () => confirmDialog('Remove this viewer?', 'They can no longer sign in.', 'Remove', async () => { await api(`/api/portal/users/${b.dataset.pdel}`, { method: 'DELETE' }); render(); })));
    return;
  }
  return renderPortalDashboard(el, T);
}

/* ---------- init ---------- */
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
window.go = go;                    // inline onclick handlers resolve on window
window.triggerRun = triggerRun;
$('#menuBtn').innerHTML = icon('menu');
$('#menuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#searchIcon').innerHTML = icon('search');
$('#searchBtn').addEventListener('click', openCmdk);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdk(); }
});
$('#themeBtn').addEventListener('click', cycleTheme);
$('#avatarChev').innerHTML = icon('chevdown');
$('#avatarBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDropdown(e.currentTarget, [
    { key: 'bp', icon: 'blueprint', label: 'Open blueprint', run: () => window.open('/blueprint.html', '_blank') },
    { key: 'theme', icon: 'sun', label: 'Toggle theme', run: cycleTheme },
    { sep: true },
    ...(state.me?.kind === 'user' ? [{ key: 'pw', icon: 'lock', label: 'Change password', run: () => showPasswordChange(false) }] : []),
    { key: 'out', icon: 'lock', label: 'Sign out', run: signOut },
  ]);
});
applyTheme(localStorage.getItem('sp-theme') || 'system');

/* ---------- Access requests (from the landing page) ---------- */
async function renderRequests(el) {
  setCrumb([{ label: 'Business' }, { label: 'Access requests' }]);
  el.innerHTML = skRows(4);
  const { requests } = await api('/api/access-requests');
  const STATUS = { new: 'warning', contacted: 'secondary', accepted: 'success', declined: 'outline' };
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Access requests</div>
      <div class="page-desc">People who asked for access on the home page. Reply by email, then connect their site under Connect a client.</div></div></div>
    <div class="card"><div class="table-wrap" style="border:0;border-radius:0"><table class="table">
      <thead><tr><th>Who</th><th>Website</th><th>Message</th><th>Received</th><th>Status</th></tr></thead>
      <tbody>${requests.map((r) => `<tr>
        <td><div style="font-weight:600">${esc(r.name)}</div><div class="cell-sub"><a href="mailto:${esc(r.email)}">${esc(r.email)}</a>${r.company ? ` · ${esc(r.company)}` : ''}</div></td>
        <td class="mono" style="font-size:.8rem">${esc(r.website || '—')}</td>
        <td style="max-width:22rem;white-space:pre-wrap;font-size:.85rem">${esc(r.message || '—')}</td>
        <td>${when(r.created_at)}</td>
        <td>${isAdmin()
          ? `<select class="select" data-req="${esc(r.id)}" style="min-width:8rem">${Object.keys(STATUS).map((k) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${k}</option>`).join('')}</select>`
          : `<span class="badge ${STATUS[r.status] ?? 'secondary'}">${esc(r.status)}</span>`}</td>
      </tr>`).join('') || `<tr><td colspan="5">${emptyState('inbox', 'No requests yet', 'Requests from the Request access form on your home page show up here.')}</td></tr>`}</tbody>
    </table></div></div>`;
  $$('[data-req]', el).forEach((sel) => sel.addEventListener('change', async () => {
    try {
      await api(`/api/access-requests/${sel.dataset.req}`, { method: 'PATCH', body: { status: sel.value } });
      toast('Request updated');
      state.newRequests = (await api('/api/access-requests')).new_count ?? 0;
      renderSideNav(); highlightNav('#/requests');
    } catch (e) { toast('Could not update', e.message, 'err'); }
  }));
}
async function boot() {
  $('#logoMark').innerHTML = icon('sparkles');
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin', headers: TOKEN ? { authorization: `Bearer ${TOKEN}` } : {} });
    if (res.status === 401) { if (TOKEN) { localStorage.removeItem(TOKEN_KEY); TOKEN = ''; } return showLogin(); }
    state.me = await res.json();
  } catch { return showLogin('Could not reach the app. Check your connection and try again.'); }
  shellHidden(false);
  $('#avatarBtn .avatar').textContent = initials(state.me.name || state.me.email || 'Admin');
  if (state.me.must_change_password) return showPasswordChange(true);
  if (isClientUser()) { renderPortalNav(); return render(); }
  await loadClients();
  state.openAlerts = (await api('/api/alerts').catch(() => ({ alerts: [] }))).alerts.length;
  state.newRequests = (await api('/api/access-requests').catch(() => ({ new_count: 0 }))).new_count ?? 0;
  renderSideNav();
  render();
}
boot();
