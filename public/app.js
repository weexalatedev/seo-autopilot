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
const state = { clients: [], dash: null, clientsLoaded: false };

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) showLogin('Wrong or missing admin token.');
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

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
  const map = { done: ['success', 'Done'], running: ['secondary', 'Running', 1], queued: ['outline', 'Queued'], paused: ['warning', 'Paused'], failed: ['destructive', 'Failed'] };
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
    { group: 'Actions', icon: 'plus', label: 'Seed demo pilot client', hint: 'demo', run: () => seedDemo() },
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
    <div class="nav-label">Clients</div>
    <div id="sideClients"></div>
    <button class="nav-item" data-nav="#/onboarding">${icon('userplus')}Connect a client</button>
    <div class="nav-label">Business</div>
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
  const el = $('#content');
  const parts = routeParts();
  const hash = location.hash || '#/';
  highlightNav(parts.length === 0 ? '#/' : '#/' + parts[0]);
  try {
    if (!parts.length) return await renderOverview(el);
    if (parts[0] === 'approvals') return await renderGlobalApprovals(el);
    if (parts[0] === 'runs') return await renderGlobalRuns(el);
    if (parts[0] === 'log') return await renderGlobalLog(el);
    if (parts[0] === 'billing') return await renderBilling(el);
    if (parts[0] === 'onboarding') return renderOnboarding(el);
    if (parts[0] === 'client' && parts[1]) return await renderClient(el, parts[1], parts[2] || 'overview');
    return await renderOverview(el);
  } catch (e) {
    el.innerHTML = `<div class="alert alert-destructive"><div class="alert-title">Something failed</div><div class="alert-desc">${esc(e.message || e)}</div></div>`;
  }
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
function showLogin(err) {
  const el = $('#content');
  if (!el) return;
  $('#sidebar').style.display = 'none';
  $('.topbar').style.visibility = 'hidden';
  el.innerHTML = `
    <div style="max-width:26rem;margin:10vh auto 0">
      <div class="card card-pad">
        <div class="card-header" style="padding:0">
          <span class="logo-mark" id="logoMark2"></span>
          <div class="card-title" style="margin-top:.75rem">Agency admin sign-in</div>
          <div class="card-desc">Paste the admin token (the <span class="mono">ADMIN_TOKEN</span> secret). Client logins arrive with Clerk in weeks 3–4.</div>
        </div>
        <div class="card-content" style="padding:.75rem 0 0">
          <label class="label" for="tok">Admin token</label>
          <input class="input" id="tok" type="password" placeholder="paste ADMIN_TOKEN" autocomplete="off">
          <div id="tokErr" class="hint" style="color:var(--destructive)">${esc(err ?? '')}</div>
        </div>
        <div class="card-footer" style="padding-top:1rem">
          <button class="btn btn-primary" id="tokGo" style="width:100%">Sign in ${icon('chevright')}</button>
        </div>
      </div>
    </div>`;
  const tryLogin = async () => {
    const t = $('#tok').value.trim();
    try {
      const res = await fetch('/api/health', { headers: { authorization: `Bearer ${t}` } });
      if (res.status === 401) { $('#tokErr').textContent = 'Token rejected.'; return; }
      TOKEN = t; localStorage.setItem(TOKEN_KEY, t);
      $('#sidebar').style.display = '';
      $('.topbar').style.visibility = '';
      await boot();
      toast('Signed in');
    } catch (e) { $('#tokErr').textContent = String(e.message || e); }
  };
  $('#tokGo').addEventListener('click', tryLogin);
  $('#tok').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryLogin(); });
  $('#tok').focus();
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
        <div class="page-desc">Agents draft, you approve, everything is logged. Nothing publishes without your approval — enforced in code, not policy.</div></div>
      <div class="page-actions">
        <button class="btn btn-ghost btn-outline" id="seedBtn">${icon('database')}Seed demo</button>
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
      </tr>`).join('') || `<tr><td colspan="7">${emptyState('inbox', 'No clients match', 'Adjust the filters, or connect your first client site.')}</td></tr>`;
    $$('#clRows [data-nav]').forEach((r) => r.addEventListener('click', () => go(r.dataset.nav)));
  };
  $('#clSearch').addEventListener('input', drawRows);
  $('#clPlan').addEventListener('change', drawRows);
  $('#seedBtn').addEventListener('click', seedDemo);
  drawRows();
}
/* ---------- Client detail ---------- */
const CLIENT_TABS = [['overview', 'Overview', 'dashboard'], ['approvals', 'Approvals', 'clipboard'], ['log', 'Agent log', 'activity'], ['runs', 'Runs', 'rotate'], ['voice', 'Voice Card', 'mic'], ['settings', 'Settings', 'sliders']];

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
          <div class="page-desc mono">${esc(d.site?.wp_url ?? 'no site')} · ${inr(c.monthly_fee)}/mo · cap ${inr(c.ai_cap_monthly)}/mo · spend ${inr(d.month_spend_paise)} this month</div>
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
    ${impDelta != null && latest && baseline ? `<div class="alert"><div class="alert-title">Impressions ${impDelta >= 0 ? '+' : ''}${impDelta}% versus baseline</div><div class="alert-desc">${impDelta >= 0 ? 'Movement is compounding — keep the weekly rhythm.' : 'Flat early weeks are normal; foundations were fixed and content is queued.'}</div></div>` : ''}
    <div class="grid-2" style="margin-top:1rem">
      <div class="card"><div class="card-header"><div class="card-title">Work</div><div class="card-desc">Keyword Map · Content Calendar · Approvals queue</div></div>
        <div class="card-content" style="padding-top:0">
          ${(arts.artifacts || []).filter((a) => a.type === 'keyword_map' || a.type === 'content_calendar').slice(0, 6).map((a) =>
            `<button class="artifact-link" data-art="${esc(a.id)}">${icon(a.type === 'keyword_map' ? 'database' : 'clock')}${esc(a.title)}<span class="cmdk-hint">${day(a.created_at)}</span></button>`).join('') || `<p class="hint">No strategy artifacts yet — run the weekly cycle.</p>`}
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Proof</div><div class="card-desc">Reports (PDF in R2) · Audits · Agent log</div></div>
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
function approvalCard(a, { showClient = false } = {}) {
  const after = JSON.parse(a.after_json || '{}');
  const before = a.before_json ? JSON.parse(a.before_json) : null;
  const isMeta = a.kind === 'meta';
  const clientTag = showClient ? `<span class="badge secondary">${esc(a.client_name ?? '')}</span>` : '';
  return `<div class="card approval-card" data-aid="${esc(a.id)}">
    <div class="card-header" style="flex-direction:row;align-items:center;justify-content:space-between;gap:.5rem">
      <div style="min-width:0">
        <div class="card-title" style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap">
          ${clientTag}<span class="badge outline">${isMeta ? 'Meta change' : 'New draft'}</span>${esc(a.post_title)}
        </div>
        <div class="card-desc mono">${when(a.created_at)}${a.run_id ? ' · run ' + esc(a.run_id.slice(0, 14)) : ''}</div>
      </div>
    </div>
    <div class="card-content" style="padding-top:.25rem">
      ${isMeta ? `
      <div class="diff">
        <div class="before"><div class="text-xs" style="font-weight:600;margin-bottom:.35rem">BEFORE</div>
          <div class="mono" style="margin-bottom:.5rem">${esc(before?.title ?? '(no title)')}</div>
          <div class="mono text-muted" style="font-size:.72rem">${esc(before?.description ?? '(no description)')}</div>
        </div>
        <div class="after">
          <label class="label">Title</label><input class="input" data-edit="title" value="${esc(after.title ?? '')}">
          <label class="label" style="margin-top:.6rem">Description</label><textarea class="textarea" rows="3" data-edit="description">${esc(after.description ?? '')}</textarea>
          <label class="label" style="margin-top:.6rem">Focus keyword</label><input class="input" data-edit="focus_keyword" value="${esc(after.focus_keyword ?? '')}">
        </div>
      </div>` : `
      <label class="label">Draft content (editable markdown)</label>
      <textarea class="textarea" rows="10" data-edit="markdown">${esc(after.markdown ?? '')}</textarea>`}
      <div class="row" style="margin-top:.75rem">
        <button class="btn btn-primary btn-sm" data-act="approve">${icon('check')}Approve & publish</button>
        <button class="btn btn-ghost-destructive btn-sm" data-act="reject">${icon('x')}Reject</button>
        <span class="hint" style="margin:0 0 0 auto">Approving writes to WordPress and verifies the write.</span>
      </div>
    </div>
  </div>`;
}

function wireApprovalCard(card, onDone) {
  const id = card.dataset.aid;
  card.querySelector('[data-act="approve"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const edits = {};
    $$('[data-edit]', card).forEach((i) => { edits[i.dataset.edit] = i.value; });
    btn.disabled = true;
    try {
      await api(`/api/approvals/${id}/approve`, { method: 'POST', body: { edits, approved_by: 'agency admin (browser)' } });
      toast('Approved & published', 'Change is live on WordPress.');
      onDone?.();
    } catch (err) { toast('Publish failed', err.message, 'err'); btn.disabled = false; }
  });
  card.querySelector('[data-act="reject"]').addEventListener('click', () => {
    const { dlg, close } = openDialog({
      title: 'Reject this draft?',
      desc: 'The rejection and your reason go into the agent log — that honesty is why clients stay.',
      body: `<label class="label">Reason</label><textarea class="textarea" id="rejReason" placeholder="e.g. wrong city name — fix and redraft"></textarea>`,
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
  body.innerHTML = approvals.map((a) => approvalCard(a)).join('');
  $$('.approval-card', body).forEach((card) => wireApprovalCard(card, () => render()));
}
/* ---------- Agent log tab ---------- */
function logRow(l, showClient = false) {
  return `<tr>
    <td style="white-space:nowrap" class="text-muted">${when(l.created_at)}</td>
    <td>${agentBadge(l.agent)}${showClient ? `<div class="cell-sub">${esc(l.client_name ?? '')}</div>` : ''}</td>
    <td>${esc(l.action)}</td>
    <td class="text-muted" style="max-width:22rem"><span class="mono" style="font-size:.75rem">${l.before_val ? esc(l.before_val) + ' → ' : ''}${esc(l.after_val ?? '')}</span></td>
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
  const { versions } = await api(`/api/clients/${id}/voice`);
  const active = versions.find((v) => v.active) ?? versions[0];
  body.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><div class="card-title">Brand Voice Card — v${active?.version ?? 0} (active)</div>
        <div class="card-desc">Editable by you only. Change the card, every future run changes. Old runs keep the version they used.</div></div>
        <div class="card-content">
          <textarea class="textarea mono" id="voiceJson" rows="18">${esc(JSON.stringify(JSON.parse(active?.content ?? '{}'), null, 2))}</textarea>
          <div class="row" style="margin-top:.75rem">
            <button class="btn btn-primary btn-sm" id="voiceSave">${icon('check')}Save as new version</button>
            <button class="btn btn-outline btn-sm" id="voiceTpl">${icon('clipboard')}Copy template</button>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><div class="card-title">Version history</div><div class="card-desc">Every change is versioned — the audit trail for tone changes.</div></div>
        <div class="card-content" style="padding-top:0">
          ${versions.map((v) => `<div class="artifact-link" style="cursor:default">${icon('mic')}<span>v${v.version} ${v.active ? '<span class="badge success">active</span>' : ''}</span><span class="cmdk-hint">${when(v.created_at)} · by ${esc(v.created_by)}</span></div>`).join('')}
          <div class="sep" style="margin:.75rem 0"></div>
          <p class="hint mono" style="white-space:pre-wrap;font-size:.72rem">${esc(VOICE_TEMPLATE)}</p>
        </div>
      </div>
    </div>`;
  $('#voiceSave').addEventListener('click', async () => {
    try {
      const content = JSON.parse($('#voiceJson').value);
      await api(`/api/clients/${id}/voice`, { method: 'PUT', body: { content } });
      toast('Voice card saved', 'Future runs use the new version.');
      renderVoiceTab(body, id);
    } catch (e) { toast('Invalid JSON', e.message, 'err'); }
  });
  $('#voiceTpl').addEventListener('click', () => { navigator.clipboard.writeText(VOICE_TEMPLATE); toast('Template copied'); });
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
  el.insertAdjacentHTML('beforeend', `<div class="page-head"><div><div class="page-title">Approvals queue</div>
    <div class="page-desc">Every client's drafts in one screen. Nothing is live until you approve it here.</div></div></div>`);
  el.insertAdjacentHTML('beforeend', approvals.length
    ? approvals.map((a) => approvalCard(a, { showClient: true })).join('')
    : emptyState('clipboard', 'Queue is clear', 'No drafts waiting across any client. Trigger a weekly cycle from the command menu (Ctrl+K).'));
  $$('.approval-card', el).forEach((card) => wireApprovalCard(card, () => { state.clientsLoaded = false; render(); }));
}

async function renderGlobalRuns(el) {
  el.innerHTML = skRows(4);
  setCrumb([{ label: 'Operations' }, { label: 'Runs' }]);
  const { runs } = await api('/api/runs');
  el.innerHTML += `<div class="page-head"><div><div class="page-title">Runs</div>
    <div class="page-desc">One step per queue message, every step logged — cron Monday/Wednesday/Friday plus manual runs.</div></div></div>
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
  el.innerHTML += `<div class="page-head"><div><div class="page-title">Agent log</div>
    <div class="page-desc">The trust — what every agent did, what it cost, who approved it. Keep 12 months; export on cancellation.</div></div></div>
    <div class="card"><div class="table-wrap" style="border:0;border-radius:0">
    <table class="table"><thead><tr><th>When</th><th>Client</th><th>Agent</th><th>Action</th><th>Before → After</th><th>Cost</th><th>Status</th></tr></thead>
    <tbody>${logs.map((l) => logRow(l, true)).join('') || `<tr><td colspan="7">${emptyState('activity', 'No log entries yet', 'Run an agent cycle and every step will land here.')}</td></tr>`}</tbody></table></div></div>`;
}

async function renderBilling(el) {
  el.innerHTML = skRows(2);
  setCrumb([{ label: 'Business' }, { label: 'Billing' }]);
  const b = await api('/api/billing');
  el.innerHTML += `
    <div class="page-head"><div><div class="page-title">Billing</div>
      <div class="page-desc">Razorpay Subscriptions — one Plan per tier, one Subscription per client. Billing state mirrors webhooks; it is never hand-edited.</div></div></div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">Subscriptions</div><div class="card-desc">${b.subscriptions.length} linked · Plans & hosted checkout arrive in weeks 5–6</div></div>
        <div class="card-content" style="padding-top:0">
          ${b.subscriptions.map((s) => `<div class="artifact-link" style="cursor:default">${icon('creditcard')}<span>${esc(s.client_name)}</span><span class="cmdk-hint mono">${esc(s.razorpay_subscription_id)} · ${esc(s.status)}${s.next_charge_at ? ' · next ' + day(s.next_charge_at) : ''}</span></div>`).join('') || `<p class="hint">No subscriptions yet.</p>`}
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Invoices</div><div class="card-desc">Linked from payment.captured webhooks · GST invoices come from Razorpay</div></div>
        <div class="card-content" style="padding-top:0">
          ${b.invoices.map((i) => `<div class="artifact-link" style="cursor:default">${icon('filetext')}<span>${esc(i.client_name)}</span><span class="cmdk-hint tabular">${inr(i.amount)} · ${esc(i.razorpay_payment_id)} · ${day(i.created_at)}</span></div>`).join('') || `<p class="hint">No invoices yet.</p>`}
        </div></div>
    </div>
    <div class="alert" style="margin-top:1rem"><div class="alert-title">Webhook endpoint</div><div class="alert-desc mono">POST https://seo.weexalate.com/api/webhooks/razorpay — set this URL + the RAZORPAY_WEBHOOK_SECRET in the Razorpay dashboard.</div></div>`;
}
function renderOnboarding(el) {
  setCrumb([{ label: 'Clients' }, { label: 'Connect a client' }]);
  el.innerHTML = `
    <div class="page-head"><div><div class="page-title">Connect a client site</div>
      <div class="page-desc">No main passwords, ever. Scoped, revocable, encrypted — same rule as your Client Access Tracker.</div></div></div>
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
            <div><label class="label">&nbsp;</label><label style="display:flex;gap:.45rem;align-items:center;font-size:.8125rem"><input type="checkbox" id="obSkip"> Skip live probe (demo)</label></div>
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
        plan: $('#obPlan').value, skip_probe: $('#obSkip').checked,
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
/* ---------- init ---------- */
window.addEventListener('hashchange', render);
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
    { key: 'out', icon: 'lock', label: 'Sign out', run: () => { localStorage.removeItem(TOKEN_KEY); TOKEN = ''; showLogin(); } },
  ]);
});
applyTheme(localStorage.getItem('sp-theme') || 'system');

(async function boot() {
  $('#logoMark').innerHTML = icon('sparkles');
  if (!TOKEN) return showLogin();
  try {
    const res = await fetch('/api/health', { headers: { authorization: `Bearer ${TOKEN}` } });
    if (res.status === 401) return showLogin('Stored token was rejected — sign in again.');
    await loadClients();
    renderSideNav();
    render();
  } catch (e) { showLogin('Could not reach the API.'); }
})();
