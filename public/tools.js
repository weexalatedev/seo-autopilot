/* SEO Pilot: SEO health, analytics, skills, playground and brand voice screens.
   Shared by the agency app (per client, and the SEO tools page) and the client portal.
   Loaded before app.js; it uses app.js helpers ($, esc, api, icon, toast …) at call time. */

/* ---------- context: where the data comes from ---------- */
// T = { base: '/api/clients/ID' | '/api/portal', q: '' | '?client_id=ID', agency: bool, canAct: bool, clientId, key }
function seoCtxAgency(id) {
  return { base: `/api/clients/${id}`, q: '', agency: true, canAct: true, clientId: id, key: id };
}
function seoCtxPortal() {
  const role = state.me?.role;
  const agency = !isClientUser();
  return { base: '/api/portal', q: portalQ(), agency, canAct: agency || role === 'client_owner', clientId: agency ? state.preview : state.me?.client?.id, key: agency ? state.preview : 'me', portal: true };
}
function tUrl(T, path, extra = '') {
  const q = T.q ? T.q + (extra ? `&${extra}` : '') : extra ? `?${extra}` : '';
  return `${T.base}${path}${q}`;
}

/* ---------- small pieces ---------- */
const scoreTone = (s) => (s == null ? 'muted' : s >= 80 ? 'good' : s >= 50 ? 'warn' : 'bad');
const scoreWord = (s) => (s == null ? 'Not measured' : s >= 80 ? 'Good' : s >= 50 ? 'Needs work' : 'Poor');
const SEV = { error: ['Critical', 'destructive'], warning: ['Warning', 'warning'], notice: ['Notice', 'secondary'] };
const CAT = { technical: 'Technical', onpage: 'On-page', content: 'Content', performance: 'Speed' };
const sevBadge = (s) => `<span class="badge ${SEV[s]?.[1] ?? 'secondary'}">${SEV[s]?.[0] ?? esc(s)}</span>`;
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
const pctTxt = (n) => `${(Number(n || 0) * 100).toFixed(1)}%`;

function scoreRing(score, label = 'SEO score', size = 132) {
  const r = 52, c = 2 * Math.PI * r;
  const v = score == null ? 0 : Math.max(0, Math.min(100, score));
  const tone = scoreTone(score);
  return `<div class="score-ring tone-${tone}" style="width:${size}px;height:${size}px" role="img" aria-label="${esc(label)}: ${score ?? 'not measured'} out of 100, ${scoreWord(score)}">
    <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" class="ring-track"/><circle cx="60" cy="60" r="${r}" class="ring-val" stroke-dasharray="${(v / 100) * c} ${c}" transform="rotate(-90 60 60)"/></svg>
    <div class="ring-text"><b>${score ?? '—'}</b><span>${esc(scoreWord(score))}</span></div></div>`;
}

function meter(label, value, sub = '') {
  const v = value == null ? null : Math.max(0, Math.min(100, value));
  return `<div class="meter-row"><div class="meter-top"><span>${esc(label)}</span><b class="tabular">${v == null ? 'Not measured' : v}</b></div>
    <div class="meter tone-${scoreTone(v)}"><span style="width:${v ?? 0}%"></span></div>${sub ? `<div class="hint" style="margin:.2rem 0 0">${sub}</div>` : ''}</div>`;
}

/* One-series line chart with a hover crosshair. points: [{x: label, y: number}] */
let chartSeq = 0;
function lineChart(points, { label = '', fmt = (v) => num(Math.round(v)), invert = false, height = 170, min = null, max = null } = {}) {
  const id = `ch${++chartSeq}`;
  if (!points.length) return `<div class="chart-empty">No data for this range.</div>`;
  const W = 600, H = height, pad = { l: 44, r: 10, t: 12, b: 24 };
  const ys = points.map((p) => p.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (!invert) lo = Math.min(0, lo);
  if (min != null) lo = min;
  if (max != null) hi = max;
  if (hi === lo) hi = lo + 1;
  const xAt = (i) => pad.l + (points.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
  const yAt = (v) => {
    const t = (v - lo) / (hi - lo);
    return pad.t + (invert ? t : 1 - t) * (H - pad.t - pad.b);
  };
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(p.y).toFixed(1)}`).join('');
  const base = invert ? pad.t : H - pad.b;
  const area = `${path}L${xAt(points.length - 1).toFixed(1)},${base}L${xAt(0).toFixed(1)},${base}Z`;
  const ticks = [lo, (lo + hi) / 2, hi];
  const xl = [0, Math.floor((points.length - 1) / 2), points.length - 1]
    .filter((v, i, a) => a.indexOf(v) === i)
    .filter((v, i, a) => i === 0 || day(points[v].x) !== day(points[a[i - 1]].x));
  return `<div class="chart" id="${id}" data-points='${esc(JSON.stringify(points.map((p) => [p.x, p.y])))}' data-label="${esc(label)}" data-invert="${invert ? 1 : 0}">
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)} over time">
      ${ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${yAt(t).toFixed(1)}" y2="${yAt(t).toFixed(1)}"/>`).join('')}
      <path class="area" d="${area}"/><path class="line" d="${path}"/>
      <line class="cross" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" style="display:none"/>
      <circle class="dot" r="4" style="display:none"/>
    </svg>
    ${ticks.map((t) => `<span class="ytick" style="top:${((yAt(t) / H) * 100).toFixed(2)}%">${esc(fmt(t))}</span>`).join('')}
    ${xl.map((i) => `<span class="xtick" style="left:${((xAt(i) / W) * 100).toFixed(2)}%">${esc(day(points[i].x))}</span>`).join('')}
    <div class="chart-tip" style="display:none"></div>
  </div>`;
}
function wireCharts(scope, fmtByLabel = {}) {
  $$('.chart[data-points]', scope).forEach((box) => {
    const pts = JSON.parse(box.dataset.points);
    const svg = $('svg', box), cross = $('.cross', box), dot = $('.dot', box), tip = $('.chart-tip', box);
    const path = $('.line', box);
    const fmt = fmtByLabel[box.dataset.label] ?? ((v) => num(Math.round(v)));
    const move = (clientX) => {
      const r = box.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      const x = ((clientX - r.left) / r.width) * vb.width;
      const pad = 44, W = vb.width - 10;
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((x - pad) / (W - pad)) * (pts.length - 1))));
      const seg = path.getAttribute('d').split(/[ML]/).filter(Boolean)[i].split(',').map(Number);
      cross.setAttribute('x1', seg[0]); cross.setAttribute('x2', seg[0]); cross.style.display = '';
      dot.setAttribute('cx', seg[0]); dot.setAttribute('cy', seg[1]); dot.style.display = '';
      tip.style.display = '';
      tip.innerHTML = `<b>${esc(fmt(pts[i][1]))}</b><span>${esc(String(pts[i][0]).length > 10 ? when(pts[i][0]) : day(pts[i][0]))}</span>`;
      const left = (seg[0] / vb.width) * r.width;
      tip.style.left = `${Math.min(Math.max(left, 50), r.width - 50)}px`;
    };
    box.addEventListener('mousemove', (e) => move(e.clientX));
    box.addEventListener('touchstart', (e) => move(e.touches[0].clientX), { passive: true });
    box.addEventListener('mouseleave', () => { cross.style.display = dot.style.display = tip.style.display = 'none'; });
  });
}

function deltaTxt(now, prev, { invert = false, isRate = false, abs = false } = {}) {
  if (prev == null || now == null) return '';
  if (!prev && !now) return '<span class="delta">no change</span>';
  const d = isRate ? (now - prev) * 100 : abs ? now - prev : prev ? ((now - prev) / prev) * 100 : 100;
  const flat = isRate || abs ? Math.abs(d) < 0.05 : Math.abs(d) < 0.5;
  if (flat) return '<span class="delta">same as the previous period</span>';
  const good = invert ? d < 0 : d > 0;
  const txt = isRate ? `${d >= 0 ? '+' : ''}${d.toFixed(1)} pts` : abs ? `${d >= 0 ? '+' : ''}${d.toFixed(1)}` : `${d >= 0 ? '+' : ''}${Math.round(d)}%`;
  return `<span class="delta ${good ? 'up' : 'down'}">${txt} vs previous${abs && invert ? (good ? ' (better)' : ' (worse)') : ''}</span>`;
}

function statusNote(status, src, T, error) {
  if (status === 'ok') return '';
  const what = src === 'gsc' ? 'Search Console' : 'Google Analytics';
  const msg = status === 'not_connected'
    ? (T.agency ? `${what} isn't linked for this client yet. Add the property id in the client's Settings.` : `Your agency hasn't linked ${what} yet.`)
    : status === 'not_configured' ? `Google access isn't set up on the server yet, so ${what} data can't be read.`
      : `${what} couldn't be read just now: ${error ?? 'unknown error'}.`;
  return `<div class="alert" style="margin-bottom:1rem"><div class="alert-desc">${esc(msg)}</div></div>`;
}

function dataTable(headers, rows, { numeric = [] } = {}) {
  if (!rows.length) return '<p class="hint">Nothing to show yet.</p>';
  return `<div class="table-wrap"><table class="table"><thead><tr>${headers.map((h, i) => `<th class="${numeric.includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${numeric.includes(i) ? 'num tabular' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const pathOf = (u) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };

/* ---------- SEO health ---------- */
async function renderSeoHealth(el, T) {
  el.innerHTML = skCards(3) + skRows(4);
  const o = await api(tUrl(T, '/seo'));
  const runBtn = T.canAct ? `<button class="btn btn-primary btn-sm" id="seoRun">${icon('play')}Run a fresh audit</button>` : '';
  const head = `<div class="page-head"><div><div class="page-title">SEO health</div><div class="page-desc">${o.audited ? `Last audit ${when(o.at)} · ${o.pages_scanned} pages checked` : 'A full check of the site: technical setup, on-page SEO, content and speed.'}</div></div><div class="page-actions">${runBtn}</div></div>`;
  if (!o.audited) {
    el.innerHTML = head + emptyState('shield', 'No audit yet', T.canAct ? 'Run the first audit to get a score and a list of fixes.' : 'Your first audit runs with the next weekly cycle.');
    wireAuditBtn(el, T);
    return;
  }
  const c = o.categories;
  const hist = o.history.map((h) => ({ x: h.created_at, y: h.score }));
  const sp = o.speed;
  el.innerHTML = head + `
    <div class="seo-top">
      <div class="card"><div class="card-content seo-score-card">${scoreRing(o.score)}
        <div class="seo-counts">
          <div><b class="tabular">${o.counts.error}</b>${sevBadge('error')}</div>
          <div><b class="tabular">${o.counts.warning}</b>${sevBadge('warning')}</div>
          <div><b class="tabular">${o.counts.notice}</b>${sevBadge('notice')}</div>
        </div></div></div>
      <div class="card"><div class="card-header"><div class="card-title">Score by area</div><div class="card-desc">Technical 30%, on-page 35%, content 25%, speed 10%.</div></div>
        <div class="card-content" style="padding-top:0">${meter('Technical', c.technical)}${meter('On-page', c.onpage)}${meter('Content', c.content)}${meter('Speed (mobile)', c.performance, c.performance == null ? 'Google PageSpeed had no result for this audit.' : '')}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Score over time</div><div class="card-desc">One point per audit.</div></div>
        <div class="card-content" style="padding-top:0">${hist.length > 1 ? lineChart(hist, { label: 'SEO score', height: 140, min: 0, max: 100 }) : '<p class="hint">The trend appears after the second audit.</p>'}
        ${sp ? `<div class="speed-row">${[['LCP', sp.lcp_ms != null ? `${(sp.lcp_ms / 1000).toFixed(1)} s` : '—'], ['CLS', sp.cls != null ? Number(sp.cls).toFixed(2) : '—'], ['TBT', sp.tbt_ms != null ? `${Math.round(sp.tbt_ms)} ms` : '—']].map(([k, v]) => `<div><span class="hint">${k}</span><b class="tabular">${v}</b></div>`).join('')}</div>` : ''}
        </div></div>
    </div>
    <div class="card" style="margin-top:1rem"><div class="card-header row" style="justify-content:space-between;flex-wrap:wrap;gap:.5rem">
        <div><div class="card-title">Issues to fix</div><div class="card-desc">Grouped by how much they matter. Open one to see the pages and the fix.</div></div>
        <div class="tabs-list" id="issueFilter">${[['all', 'All'], ['error', 'Critical'], ['warning', 'Warnings'], ['notice', 'Notices']].map(([k, l], i) => `<button class="tabs-trigger ${i ? '' : 'active'}" data-f="${k}">${l}</button>`).join('')}</div></div>
      <div class="card-content" style="padding-top:0" id="issueList"></div></div>
    <div class="card" style="margin-top:1rem"><div class="card-header"><div class="card-title">Pages</div><div class="card-desc">Worst first. Open a page for its own audit and fixes.</div></div>
      <div class="card-content" style="padding-top:0">${dataTable(['Page', 'Score', 'Issues', 'Words', 'Notes'], o.pages.map((p) => [
        `<button class="link-btn" data-page="${p.id}">${esc(p.title || pathOf(p.url))}</button><div class="hint mono" style="margin:0">${esc(pathOf(p.url))}</div>`,
        `<span class="score-pill tone-${scoreTone(p.score)}">${p.score}</span>`, p.issues, num(p.words),
        p.body_editable ? (p.wp_type === 'post' ? 'Post' : 'Page') : '<span class="badge outline">Page builder: title only</span>',
      ]), { numeric: [1, 2, 3] })}</div></div>`;

  const list = $('#issueList', el);
  const drawIssues = (f) => {
    const items = o.issues.filter((i) => f === 'all' || i.severity === f);
    list.innerHTML = items.length ? items.map((i, n) => `<details class="issue"${n < 2 && f !== 'all' ? ' open' : ''}>
      <summary>${sevBadge(i.severity)}<span class="issue-label">${esc(i.label)}</span><span class="badge outline">${CAT[i.category] ?? ''}</span><span class="issue-count tabular">${i.pages.length ? `${i.count} page${i.count === 1 ? '' : 's'}` : 'Site-wide'}</span></summary>
      <div class="issue-body"><p><b>How to fix:</b> ${esc(i.fix)}${i.fixer !== 'manual' ? ' <span class="badge success">Agents can fix this</span>' : ''}</p>
        ${i.detail ? `<p class="hint">${esc(i.detail)}</p>` : ''}
        ${i.pages.length ? `<div class="issue-pages">${i.pages.slice(0, 12).map((p) => `<button class="chip" data-page="${p.id}">${esc(p.title)}</button>`).join('')}${i.pages.length > 12 ? `<span class="hint">and ${i.count - 12} more</span>` : ''}</div>` : ''}
      </div></details>`).join('') : emptyState('check', 'Nothing here', 'No issues at this level.');
    $$('[data-page]', list).forEach((b) => b.addEventListener('click', () => openPageAudit(T, Number(b.dataset.page))));
  };
  drawIssues('all');
  $$('#issueFilter [data-f]', el).forEach((b) => b.addEventListener('click', () => {
    $$('#issueFilter [data-f]', el).forEach((x) => x.classList.toggle('active', x === b));
    drawIssues(b.dataset.f);
  }));
  $$('table [data-page]', el).forEach((b) => b.addEventListener('click', () => openPageAudit(T, Number(b.dataset.page))));
  wireCharts(el);
  wireAuditBtn(el, T);
}

function wireAuditBtn(el, T) {
  $('#seoRun', el)?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      if (T.agency && !T.portal) await api(`/api/clients/${T.clientId}/runs`, { method: 'POST', body: { type: 'audit' } });
      else await api(tUrl(T, '/skills/site_audit'), { method: 'POST', body: {} });
      toast('Audit started', 'The score updates here in a minute or two.');
    } catch (err) { toast('Could not start the audit', err.message, 'err'); e.currentTarget.disabled = false; }
  });
}

async function openPageAudit(T, pid) {
  const { dlg, close } = openDialog({ title: 'Page audit', body: skRows(3), lg: true });
  try {
    const p = await api(tUrl(T, `/seo/pages/${pid}`));
    const s = p.stats || {};
    const hist = p.history.map((h) => ({ x: h.created_at, y: h.score }));
    $('.dialog-title', dlg) && ($('.dialog-title', dlg).textContent = p.title || 'Page audit');
    $('.dialog-body', dlg).innerHTML = `
      <div class="row" style="gap:1rem;align-items:center;flex-wrap:wrap;margin-bottom:1rem">${scoreRing(p.score, 'Page score', 104)}
        <div style="flex:1;min-width:200px"><a class="mono hint" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>
        <div class="mini-stats">${[['Words', num(s.words)], ['H1', s.h1 ?? '—'], ['Images without alt', `${s.images_no_alt ?? 0} of ${s.images ?? 0}`], ['Internal links', s.links_internal ?? '—'], ['Readability', s.readability == null ? '—' : Math.round(s.readability)]].map(([k, v]) => `<div><span class="hint">${k}</span><b class="tabular">${v}</b></div>`).join('')}</div></div></div>
      ${s.body_editable === false ? `<div class="alert" style="margin-bottom:1rem"><div class="alert-desc">This page is built with a page builder, so agents only change its title and search snippet. Body fixes need to be made in the builder.</div></div>` : ''}
      ${p.findings.length ? p.findings.map((f) => `<div class="finding">${sevBadge(f.severity)}<div><b>${esc(f.label)}</b>${f.detail ? ` <span class="hint">(${esc(f.detail)})</span>` : ''}<div class="hint" style="margin:.15rem 0 0">${esc(f.fix)}</div></div></div>`).join('') : emptyState('check', 'No issues on this page', '')}
      ${hist.length > 1 ? `<div style="margin-top:1rem"><div class="label">Score over time</div>${lineChart(hist, { label: 'Page score', height: 120, min: 0, max: 100 })}</div>` : ''}
      ${T.canAct ? `<div class="row" style="margin-top:1rem;gap:.5rem;flex-wrap:wrap">
        <button class="btn btn-primary btn-sm" data-sk="meta_rewrite">${icon('sparkles')}Rewrite title and description</button>
        ${s.body_editable === false ? '' : `<button class="btn btn-outline btn-sm" data-sk="onpage_fix">${icon('check')}Fix on-page issues</button>`}
        <button class="btn btn-ghost btn-sm" data-sk="internal_links">Suggest internal links</button></div>
        <div id="pgSkillOut" style="margin-top:1rem"></div>` : ''}`;
    wireCharts(dlg);
    $$('[data-sk]', dlg).forEach((b) => b.addEventListener('click', async () => {
      const out = $('#pgSkillOut', dlg);
      out.innerHTML = skRows(2);
      try {
        const r = await api(tUrl(T, `/skills/${b.dataset.sk}`), { method: 'POST', body: { page_id: pid } });
        out.innerHTML = skillResultHtml(r);
        wireSkillResult(out, T);
      } catch (e) { out.innerHTML = `<div class="alert"><div class="alert-desc">${esc(e.message)}</div></div>`; }
    }));
  } catch (e) {
    $('.dialog-body', dlg).innerHTML = `<p class="hint">${esc(e.message)}</p>`;
  }
  return close;
}

/* ---------- Analytics ---------- */
async function renderAnalyticsPage(el, T, days = 28) {
  el.innerHTML = skCards(4) + skRows(3);
  const d = await api(tUrl(T, '/analytics/detail', `days=${days}`));
  const g = d.gsc, a = d.ga4;
  const range = `<div class="tabs-list" id="rangePick">${[7, 28, 90].map((n) => `<button class="tabs-trigger ${n === d.days ? 'active' : ''}" data-days="${n}">${n} days</button>`).join('')}</div>`;
  const kp = (label, val, delta, ic) => kpi(label, val, delta || '&nbsp;', ic);
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Analytics</div><div class="page-desc">${day(d.range.start)} to ${day(d.range.end)}, compared with the ${d.days} days before. Search Console runs about two days behind.${d.demo ? ' Showing sample data.' : ''}</div></div><div class="page-actions">${range}</div></div>
    ${statusNote(g.status, 'gsc', T, g.error)}${statusNote(a.status, 'ga4', T, a.error)}
    ${g.status === 'ok' ? `<div class="kpis">
      ${kp('Clicks from Google', num(g.totals.clicks), deltaTxt(g.totals.clicks, g.prev.clicks), 'trendup')}
      ${kp('Impressions', num(g.totals.impressions), deltaTxt(g.totals.impressions, g.prev.impressions), 'activity')}
      ${kp('Click-through rate', pctTxt(g.totals.ctr), deltaTxt(g.totals.ctr, g.prev.ctr, { isRate: true }), 'sparkles')}
      ${kp('Average position', g.totals.position ? g.totals.position.toFixed(1) : '—', g.prev.position ? deltaTxt(g.totals.position, g.prev.position, { invert: true, abs: true }) : '', 'chart')}
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">Clicks per day</div></div><div class="card-content" style="padding-top:0">${lineChart(g.series.map((p) => ({ x: p.date, y: p.clicks })), { label: 'Clicks' })}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Impressions per day</div></div><div class="card-content" style="padding-top:0">${lineChart(g.series.map((p) => ({ x: p.date, y: p.impressions })), { label: 'Impressions' })}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Click-through rate</div></div><div class="card-content" style="padding-top:0">${lineChart(g.series.map((p) => ({ x: p.date, y: +(p.ctr * 100).toFixed(2) })), { label: 'CTR', fmt: (v) => `${Number(v).toFixed(1)}%` })}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Average position</div><div class="card-desc">Lower is better, so the chart is drawn upside down.</div></div><div class="card-content" style="padding-top:0">${lineChart(g.series.filter((p) => p.impressions).map((p) => ({ x: p.date, y: +p.position.toFixed(1) })), { label: 'Position', invert: true, fmt: (v) => Number(v).toFixed(1) })}</div></div>
    </div>
    <div class="grid-2" style="margin-top:1rem">
      <div class="card"><div class="card-header"><div class="card-title">Top pages</div></div><div class="card-content" style="padding-top:0">${dataTable(['Page', 'Clicks', 'Impr.', 'Pos.'], g.pages.map((p) => [`<span class="mono">${esc(pathOf(p.key))}</span>`, num(p.clicks), num(p.impressions), p.position.toFixed(1)]), { numeric: [1, 2, 3] })}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Top searches</div></div><div class="card-content" style="padding-top:0">${dataTable(['Search', 'Clicks', 'CTR', 'Pos.'], g.queries.map((q) => [esc(q.key), num(q.clicks), pctTxt(q.ctr), q.position.toFixed(1)]), { numeric: [1, 2, 3] })}</div></div>
    </div>` : ''}
    ${a.status === 'ok' ? `<div class="kpis" style="margin-top:1rem">
      ${kp('Website visits', num(a.totals.sessions), deltaTxt(a.totals.sessions, a.prev.sessions), 'globe')}
      ${kp('Visitors', num(a.totals.users), deltaTxt(a.totals.users, a.prev.users), 'users')}
      ${kp('Engagement rate', pctTxt(a.totals.engagement_rate), deltaTxt(a.totals.engagement_rate, a.prev.engagement_rate, { isRate: true }), 'activity')}
      ${kp('Leads and key actions', num(a.totals.key_events), deltaTxt(a.totals.key_events, a.prev.key_events), 'check')}
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><div class="card-title">Visits per day</div></div><div class="card-content" style="padding-top:0">${lineChart(a.series.map((p) => ({ x: p.date, y: p.sessions })), { label: 'Visits' })}</div></div>
      <div class="card"><div class="card-header"><div class="card-title">Top landing pages</div></div><div class="card-content" style="padding-top:0">${dataTable(['Page', 'Visits', 'Visitors'], a.pages.map((p) => [`<span class="mono">${esc(p.key || '(not set)')}</span>`, num(p.sessions), num(p.users)]), { numeric: [1, 2] })}</div></div>
    </div>` : ''}
    ${g.status !== 'ok' && a.status !== 'ok' ? emptyState('chart', 'No analytics yet', 'Charts appear here once Search Console or Google Analytics is linked.') : ''}`;
  wireCharts(el, { CTR: (v) => `${Number(v).toFixed(1)}%`, Position: (v) => Number(v).toFixed(1) });
  $$('#rangePick [data-days]', el).forEach((b) => b.addEventListener('click', () => renderAnalyticsPage(el, T, Number(b.dataset.days)).catch((e) => showLoadError(el, e))));
}

/* ---------- skill results ---------- */
function skillResultHtml(r) {
  const tone = r.status === 'done' ? '' : r.status === 'refused' ? 'refused' : 'failed';
  const blocks = (r.blocks || []).map((b) => {
    if (b.type === 'text') return `<p>${esc(b.text)}</p>`;
    if (b.type === 'score') return `<div class="row" style="gap:1rem;align-items:center;flex-wrap:wrap">${scoreRing(b.score, b.label || 'Score', 96)}${b.categories ? `<div style="flex:1;min-width:180px">${Object.entries(b.categories).map(([k, v]) => meter(CAT[k] ?? k, v)).join('')}</div>` : ''}</div>`;
    if (b.type === 'kv') return `<div class="kv">${b.items.map((i) => `<div><span class="hint">${esc(i.label)}</span><span>${esc(i.value)}</span></div>`).join('')}</div>`;
    if (b.type === 'list') return `<ul class="plain-list">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
    if (b.type === 'table') return dataTable(b.headers, b.rows.map((row) => row.map((c) => esc(c))));
    if (b.type === 'issues') return b.items.map((i) => `<div class="finding">${sevBadge(i.severity)}<div><b>${esc(i.label)}</b>${i.count ? ` <span class="hint">(${i.count})</span>` : ''}${i.detail ? ` <span class="hint">(${esc(i.detail)})</span>` : ''}<div class="hint" style="margin:.15rem 0 0">${esc(i.fix)}</div></div></div>`).join('');
    if (b.type === 'options') return `<div class="options" data-page="${b.page_id}">${b.items.map((o, n) => `<div class="option"><div class="option-t">${esc(o.title)} <span class="hint tabular">${o.title.length} chars</span></div><div class="hint" style="margin:.15rem 0 .5rem">${esc(o.description)} <span class="tabular">(${o.description.length})</span></div>
      <button class="btn btn-outline btn-sm" data-apply="${n}">${icon('check')}Use this one</button></div>`).join('')}</div>`;
    return '';
  }).join('');
  return `<div class="skill-result ${tone}" data-result='${esc(JSON.stringify(r.blocks?.find((b) => b.type === 'options') ?? null))}'>
    <div class="skill-result-head"><b>${esc(r.title)}</b>${r.cost_paise ? `<span class="hint tabular">AI cost ${inr(r.cost_paise)}</span>` : ''}</div>
    <p class="${tone ? 'hint' : ''}">${esc(r.summary)}</p>${blocks}
    ${r.approval ? `<p class="hint">${r.approval.state === 'applied' ? 'Applied to the site. Undo is in Changes.' : r.approval.state === 'failed' ? 'Saved in Approvals, but WordPress did not accept it yet.' : 'Waiting in Approvals.'}</p>` : ''}</div>`;
}
function wireSkillResult(scope, T, onApplied) {
  $$('.skill-result', scope).forEach((box) => {
    const opt = JSON.parse(box.dataset.result || 'null');
    if (!opt) return;
    $$('[data-apply]', box).forEach((b) => b.addEventListener('click', async () => {
      const item = opt.items[Number(b.dataset.apply)];
      $$('[data-apply]', box).forEach((x) => { x.disabled = true; });
      try {
        const r = await api(tUrl(T, '/skills/meta_rewrite'), { method: 'POST', body: { page_id: opt.page_id, apply: item } });
        box.insertAdjacentHTML('afterend', skillResultHtml(r));
        box.nextElementSibling?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        toast(r.status === 'done' ? (r.approval?.state === 'applied' ? 'Applied to the site' : 'Sent for approval') : 'Not sent', r.summary, r.status === 'done' ? 'ok' : 'err');
        onApplied?.(r);
      } catch (e) { toast('Not sent', e.message, 'err'); $$('[data-apply]', box).forEach((x) => { x.disabled = false; }); }
    }));
  });
}

/* ---------- Skills library ---------- */
const SKILL_ICON = { seo_summary: 'shield', page_audit: 'search', site_audit: 'rotate', meta_rewrite: 'sparkles', onpage_fix: 'check', internal_links: 'external', keyword_ideas: 'database', blog_draft: 'filetext', competitor_check: 'globe', traffic_summary: 'trendup' };

function usageCard(u) {
  const pct = u.month_cap_paise ? Math.round((u.month_paise / u.month_cap_paise) * 100) : 0;
  return `<div class="card"><div class="card-header"><div class="card-title">AI usage this month</div><div class="card-desc">Skills that use AI count toward this account's limits.</div></div>
    <div class="card-content" style="padding-top:0">
      <div class="row" style="justify-content:space-between"><span>${inr(u.month_paise)} of ${inr(u.month_cap_paise)}</span><span class="hint tabular">${pct}%</span></div>${spendPct(u.month_paise, u.month_cap_paise)}
      <div class="row" style="justify-content:space-between;margin-top:.75rem"><span>Today ${inr(u.today_paise)} of ${inr(u.day_cap_paise)}</span></div>${spendPct(u.today_paise, u.day_cap_paise)}
      <p class="hint" style="margin-top:.75rem">${u.skill_runs_30d} skill runs in the last 30 days.${u.kill_switch ? ' AI is switched off for this account.' : ''}</p></div></div>`;
}

async function renderSkillsPage(el, T, opts = {}) {
  el.innerHTML = skCards(3) + skRows(3);
  const d = await api(tUrl(T, '/skills'));
  const pageOpts = (sel) => `<select class="select" data-in="page_id"><option value="">Pick a page…</option>${d.pages.map((p) => `<option value="${p.id}" ${String(sel) === String(p.id) ? 'selected' : ''}>${esc(p.title)}${p.builder ? ' (page builder)' : ''}</option>`).join('')}</select>`;
  const inputFor = (s) => {
    if (s.input === 'page') return pageOpts();
    if (s.input === 'page_or_url') return pageOpts() + `<input class="input" data-in="url" placeholder="or paste an address on this site">`;
    if (s.input === 'url') return `<input class="input" data-in="url" placeholder="https://competitor.com/page">`;
    if (s.input === 'topic') return `<input class="input" data-in="topic" placeholder="${s.id === 'blog_draft' ? 'What should the post be about?' : 'A service or topic (optional)'}">`;
    return '';
  };
  const tag = (s) => [s.ai ? '<span class="badge secondary">Uses AI</span>' : '<span class="badge outline">Free</span>', s.changes === 'wordpress' ? '<span class="badge warning">Changes the site</span>' : s.changes === 'run' ? '<span class="badge outline">Runs in background</span>' : ''].join(' ');
  el.innerHTML = `${opts.noHead ? '' : `<div class="page-head"><div><div class="page-title">Skills</div><div class="page-desc">One-click SEO actions for this site. Anything that changes the site follows this account's approval setting, and AI skills stay inside its spending limits.</div></div></div>`}
    <div class="skills-layout">
      <div class="skills-grid">${d.skills.map((s) => `<div class="card skill-card ${s.allowed ? '' : 'locked'}" data-skill="${s.id}">
        <div class="card-content"><div class="skill-top"><span class="kpi-icon">${icon(SKILL_ICON[s.id] ?? 'sparkles')}</span><div><div class="skill-name">${esc(s.name)}</div><div class="skill-tags">${tag(s)}</div></div></div>
          <p class="hint">${esc(s.desc)}</p>
          ${s.allowed ? `<div class="skill-inputs">${inputFor(s)}</div><button class="btn btn-primary btn-sm" data-go>${icon('play')}Run</button>` : `<p class="hint">${icon('lock')} Only the account owner can run this.</p>`}
          <div class="skill-out"></div></div></div>`).join('')}</div>
      <div class="skills-side">${usageCard(d.usage)}
        <div class="card" style="margin-top:1rem"><div class="card-header"><div class="card-title">Recent runs</div></div><div class="card-content" style="padding-top:0">
          ${d.history.length ? d.history.slice(0, 10).map((h) => `<div class="hist-row"><div><b>${esc(h.title)}</b><div class="hint" style="margin:0">${esc(h.summary).slice(0, 110)}</div></div><div class="hint tabular" style="margin:0;text-align:right">${day(h.created_at)}<br>${h.source === 'playground' ? 'Playground' : 'Skill'}</div></div>`).join('') : '<p class="hint">No runs yet.</p>'}
        </div></div></div>
    </div>`;
  $$('.skill-card [data-go]', el).forEach((b) => b.addEventListener('click', async () => {
    const card = b.closest('.skill-card');
    const body = {};
    $$('[data-in]', card).forEach((i) => { if (i.value.trim()) body[i.dataset.in] = i.dataset.in === 'page_id' ? Number(i.value) : i.value.trim(); });
    const out = $('.skill-out', card);
    out.innerHTML = '<div class="sk" style="height:3rem;margin-top:.75rem"></div>';
    b.disabled = true;
    try {
      const r = await api(tUrl(T, `/skills/${card.dataset.skill}`), { method: 'POST', body });
      out.innerHTML = skillResultHtml(r);
      wireSkillResult(out, T);
      wireCharts(out);
    } catch (e) { out.innerHTML = `<div class="skill-result failed"><p class="hint">${esc(e.message)}</p></div>`; }
    b.disabled = false;
  }));
}

/* ---------- Playground ---------- */
const PG_EXAMPLES = ["How's my SEO doing?", 'Audit the home page', 'Rewrite the title for the AMC plans page', 'Keyword ideas for generator rental', 'Write a blog post about monsoon generator care', 'How much traffic did we get this month?'];
const pgKey = (T) => `pg:${T.key}`;
const pgLoad = (T) => { try { return JSON.parse(sessionStorage.getItem(pgKey(T)) || '[]'); } catch { return []; } };
const pgSave = (T, msgs) => { try { sessionStorage.setItem(pgKey(T), JSON.stringify(msgs.slice(-30))); } catch { /* full */ } };

async function renderPlayground(el, T, opts = {}) {
  const msgs = pgLoad(T);
  const can = T.canAct || state.me?.role === 'client_viewer';
  el.innerHTML = `${opts.noHead ? '' : `<div class="page-head"><div><div class="page-title">Playground</div><div class="page-desc">Ask for SEO work in plain words. It runs the right skill on this site, in this account's brand voice. Changes to the site wait for approval unless the account is set to auto-apply.</div></div>
      <div class="page-actions"><button class="btn btn-ghost btn-sm" id="pgClear">Clear</button></div></div>`}
    <div class="card pg-card"><div class="pg-log" id="pgLog"></div>
      <div class="pg-examples" id="pgEx">${PG_EXAMPLES.map((x) => `<button class="chip" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <form class="pg-input" id="pgForm"><textarea class="textarea" id="pgText" rows="2" placeholder="For example: fix the alt text on the rental page" ${can ? '' : 'disabled'}></textarea>
        <button class="btn btn-primary" type="submit" ${can ? '' : 'disabled'}>${icon('send')}<span>Send</span></button></form>
      ${state.me?.role === 'client_viewer' ? '<p class="hint" style="padding:0 1rem 1rem">View-only logins can ask for checks and summaries. Changes and AI work need the account owner.</p>' : ''}
    </div>`;
  const log = $('#pgLog', el);
  const draw = () => {
    log.innerHTML = msgs.length ? msgs.map((m) => m.role === 'user'
      ? `<div class="pg-msg me"><div class="pg-bubble">${esc(m.text)}</div></div>`
      : `<div class="pg-msg bot"><span class="pg-av">${icon('sparkles')}</span><div class="pg-bubble">${m.result ? skillResultHtml(m.result) : `<p>${esc(m.text)}</p>`}</div></div>`).join('')
      : `<div class="pg-empty">${icon('sparkles')}<b>What should we work on?</b><span class="hint">Try one of the examples below, or type your own.</span></div>`;
    wireSkillResult(log, T, (r) => { msgs.push({ role: 'bot', text: r.summary, result: r }); pgSave(T, msgs); });
    log.closest('.pg-card').classList.toggle('has-msgs', msgs.length > 0);
    log.scrollTop = log.scrollHeight;
  };
  draw();
  const send = async (text) => {
    if (!text.trim()) return;
    msgs.push({ role: 'user', text });
    msgs.push({ role: 'bot', text: '…' });
    draw();
    log.lastElementChild.querySelector('.pg-bubble').innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    try {
      const r = await api(tUrl(T, '/playground'), { method: 'POST', body: { text } });
      msgs[msgs.length - 1] = { role: 'bot', text: r.reply, result: r.result };
    } catch (e) { msgs[msgs.length - 1] = { role: 'bot', text: e.message }; }
    pgSave(T, msgs);
    draw();
  };
  $('#pgForm', el).addEventListener('submit', (e) => { e.preventDefault(); const t = $('#pgText', el); const v = t.value; t.value = ''; send(v); });
  $('#pgText', el).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#pgForm', el).requestSubmit(); } });
  $$('[data-ex]', el).forEach((b) => b.addEventListener('click', () => { if (can) send(b.dataset.ex); }));
  $('#pgClear', el)?.addEventListener('click', () => { msgs.length = 0; pgSave(T, msgs); draw(); });
  const pending = sessionStorage.getItem('pg:pending');
  if (pending && can) { sessionStorage.removeItem('pg:pending'); send(pending); }
}

/* ---------- Brand voice (client portal) ---------- */
const VOICE_FIELD_LABEL = {
  business: 'Business and what it does', services: 'Services', cities: 'Cities served', audience: 'Who you want to reach', not_audience: 'Who it is not for',
  tone: 'Tone of voice', words_to_use: 'Words and phrases to use', banned_words: 'Words never to use', proof: 'Real proof (years, awards, numbers)',
  good_examples: 'Writing you like', bad_examples: 'Writing to avoid', real_questions: 'Questions customers really ask', client_prompt: 'Your own instructions',
  global_prompt: 'Agency prompt', competitors_never_mention: 'Competitors never to name', claims_never_invent: 'Claims never to invent',
};
const VOICE_LISTS = new Set(['services', 'cities', 'words_to_use', 'banned_words', 'proof', 'good_examples', 'bad_examples', 'real_questions', 'competitors_never_mention', 'claims_never_invent']);
const voiceHistoryHtml = (hist, agency = false) => hist.length ? hist.map((h) => `<div class="hist-row"><div><b>${esc(h.by)}</b><div class="hint" style="margin:0">Changed ${h.fields.map((f) => esc((f === 'client_prompt' && agency ? "client's own instructions" : VOICE_FIELD_LABEL[f] ?? f).toLowerCase())).join(', ')}</div></div><div class="hint tabular" style="margin:0;white-space:nowrap">${day(h.at)}</div></div>`).join('') : '<p class="hint">No edits yet.</p>';

async function renderPortalVoice(el, T) {
  el.innerHTML = skRows(4);
  const r = await api(tUrl(T, '/voice'));
  const card = r.voice?.content ?? {};
  const ed = r.editable;
  const val = (k) => VOICE_LISTS.has(k) ? (card[k] ?? []).join('\n') : (card[k] ?? '');
  const field = (k, rows = 3, ph = '') => {
    const label = `<label class="label" for="pv_${k}">${VOICE_FIELD_LABEL[k]}</label>`;
    if (!ed) return `<div>${label}<div class="readonly-val">${esc(val(k)) || '<span class="hint">Not set</span>'}</div></div>`;
    return VOICE_LISTS.has(k) || rows > 1
      ? `<div>${label}<textarea class="textarea" id="pv_${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(val(k))}</textarea></div>`
      : `<div>${label}<input class="input" id="pv_${k}" value="${esc(val(k))}" placeholder="${esc(ph)}"></div>`;
  };
  el.innerHTML = `<div class="page-head"><div><div class="page-title">Brand voice</div><div class="page-desc">How every title, description and post about your business should sound. ${ed ? 'Changes apply to the next piece of work.' : ''}</div></div></div>
    ${r.locked ? `<div class="alert" style="margin-bottom:1rem"><div class="alert-title">${icon('lock')} Editing is locked</div><div class="alert-desc">Your agency has locked these settings. Ask them if something needs to change.</div></div>`
      : !ed ? `<div class="alert" style="margin-bottom:1rem"><div class="alert-desc">${T.agency ? 'This is what the client sees. They can edit it when signed in as the account owner.' : 'You have view-only access. The account owner can change these.'}</div></div>` : ''}
    <div class="grid-main">
      <div class="card"><div class="card-header"><div class="card-title">Your voice</div><div class="card-desc">One item per line in the lists. Your agency also keeps its own SEO rules, which always apply.</div></div>
        <div class="card-content" style="display:grid;gap:.85rem">
          ${field('client_prompt', 6, 'For example: We are a family firm since 1998. Speak to factory managers. Mention our same-day visits where it fits.')}
          ${ed ? `<div class="hint" style="margin:-.5rem 0 0"><span id="pvCount">0</span> / ${r.prompt_max} characters</div>` : ''}
          ${field('tone', 1, 'Warm, expert, plain English')}
          <div class="grid-2" style="gap:.75rem">${field('audience', 1, 'Factory owners in Gujarat')}${field('not_audience', 1, 'Home users')}</div>
          ${field('business', 1)}
          <div class="grid-2" style="gap:.75rem">${field('services')}${field('cities')}</div>
          <div class="grid-2" style="gap:.75rem">${field('words_to_use', 3, 'genset\nsame-day visit')}${field('banned_words', 3, 'cheap\nbest in the world')}</div>
          <div class="grid-2" style="gap:.75rem">${field('good_examples')}${field('bad_examples')}</div>
          <div class="grid-2" style="gap:.75rem">${field('proof')}${field('real_questions')}</div>
          ${ed ? `<div class="row"><button class="btn btn-primary btn-sm" id="pvSave">${icon('check')}Save brand voice</button><span class="hint" id="pvErr" style="color:var(--destructive)"></span></div>` : ''}
        </div></div>
      <div class="card"><div class="card-header"><div class="card-title">Edit history</div><div class="card-desc">Who changed what, newest first.</div></div>
        <div class="card-content" style="padding-top:0">${voiceHistoryHtml(r.history)}</div></div>
    </div>`;
  if (!ed) return;
  const cp = $('#pv_client_prompt', el);
  const cnt = () => { $('#pvCount', el).textContent = String(cp.value.length); };
  cp.addEventListener('input', cnt); cnt();
  $('#pvSave', el).addEventListener('click', async (e) => {
    const content = {};
    for (const k of r.fields) {
      const i = $(`#pv_${k}`, el);
      if (!i) continue;
      content[k] = VOICE_LISTS.has(k) ? i.value.split('\n').map((x) => x.trim()).filter(Boolean) : i.value;
    }
    e.currentTarget.disabled = true;
    try {
      const x = await api(tUrl(T, '/voice'), { method: 'PUT', body: { content } });
      toast(x.changed?.length ? 'Brand voice saved' : 'Nothing changed', x.changed?.length ? 'The next piece of work uses it.' : '');
      renderPortalVoice(el, T);
    } catch (err) { $('#pvErr', el).textContent = err.message; e.currentTarget.disabled = false; }
  });
}

/* ---------- Client portal dashboard ---------- */
async function renderPortalDashboard(el, T) {
  el.innerHTML = skCards(4) + skRows(3);
  const [ov, goals, seo, changes] = await Promise.all([
    api(tUrl(T, '/overview')), api(tUrl(T, '/goals')), api(tUrl(T, '/seo')).catch(() => ({ audited: false })), api(tUrl(T, '/changes')).catch(() => ({ changes: [] })),
  ]);
  if (!T.agency) setCrumb([{ label: ov.client.name }, { label: 'Dashboard' }]);
  const g = ov.analytics?.gsc, a4 = ov.analytics?.ga4;
  const ch = (l, p, k) => (l && p && l !== p ? `${pct(diffPct(p[k], l[k]))} vs last week` : 'first week of data');
  const nav = (p) => (T.agency ? `#/portal-preview/${p}` : `#/${p}`);
  el.innerHTML = `<div class="page-head"><div><div class="page-title">${esc(ov.client.name)}</div><div class="page-desc mono">${esc(ov.site?.wp_url ?? '')}</div></div></div>
    <div class="dash-top">
      <div class="card dash-score"><div class="card-content">${scoreRing(seo.audited ? seo.score : null)}
        <div><div class="card-title">SEO score</div><p class="hint">${seo.audited ? `${seo.counts.error} critical issues and ${seo.counts.warning} warnings across ${seo.pages_scanned} pages.` : 'Your first audit runs with the next weekly cycle.'}</p>
        <button class="btn btn-outline btn-sm" onclick="go('${nav('seo')}')">See SEO health</button></div></div></div>
      <div class="kpis dash-kpis">
        ${kpi('Google clicks · 28 days', g?.latest?.clicks ?? '—', g?.latest ? ch(g.latest, g.previous, 'clicks') : 'Search Console not linked yet', 'trendup')}
        ${kpi('Website visits · 28 days', a4?.latest?.sessions ?? '—', a4?.latest ? ch(a4.latest, a4.previous, 'sessions') : 'Analytics not linked yet', 'activity')}
        ${kpi('Leads and key actions', a4?.latest?.key_events ?? '—', a4?.latest ? ch(a4.latest, a4.previous, 'key_events') : '—', 'sparkles')}
        ${kpi('Improvements · 30 days', ov.counts?.changes_30d ?? 0, `${ov.counts?.waiting_approval ?? 0} waiting for approval`, 'check')}
      </div>
    </div>
    <div class="card ask-card" style="margin-top:1rem"><div class="card-content">
      <div class="ask-title">${icon('sparkles')}<b>Ask your SEO assistant</b></div>
      <form class="ask-row" id="askForm"><input class="input" id="askText" placeholder="For example: how is my SEO doing?"><button class="btn btn-primary" type="submit">Ask</button></form>
      <div class="pg-examples" style="padding:0;margin-top:.6rem">${PG_EXAMPLES.slice(0, 4).map((x) => `<button class="chip" data-ask="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    </div></div>
    <div class="grid-2" style="margin-top:1rem">
      <div class="card"><div class="card-header"><div class="card-title">Goals</div></div><div class="card-content" style="padding-top:0">${goals.goals.length ? goalBars(goals.goals) : '<p class="hint">No goals set yet.</p>'}</div></div>
      <div class="card"><div class="card-header row" style="justify-content:space-between"><div class="card-title">Latest changes</div><button class="btn btn-ghost btn-sm" onclick="go('${nav('changes')}')">All changes</button></div>
        <div class="card-content" style="padding-top:0">${changes.changes.length ? changes.changes.slice(0, 5).map((c) => `<div class="hist-row"><div><b>${esc(c.post_title ?? c.title ?? 'Change')}</b><div class="hint" style="margin:0">${changeKind(c.kind)}${c.status === 'reverted' ? ' · undone' : ''}</div></div><div class="hint tabular" style="margin:0">${day(c.applied_at ?? c.published_at ?? c.created_at)}</div></div>`).join('') : '<p class="hint">Nothing changed yet.</p>'}</div></div>
    </div>`;
  const ask = (t) => { if (!t.trim()) return; sessionStorage.setItem('pg:pending', t); go(nav('playground')); };
  $('#askForm', el).addEventListener('submit', (e) => { e.preventDefault(); ask($('#askText', el).value); });
  $$('[data-ask]', el).forEach((b) => b.addEventListener('click', () => ask(b.dataset.ask)));
}

/* ---------- Agency: SEO tools across all clients ---------- */
async function renderSeoTools(el, clientId, tab) {
  el.innerHTML = skRows(4);
  setCrumb([{ label: 'SEO tools' }]);
  const { clients } = await api('/api/seo/clients');
  if (!clients.length) { el.innerHTML = emptyState('globe', 'No clients yet', 'Connect a client to use the SEO tools.'); return; }
  const cur = clientId && clients.find((c) => c.id === clientId) ? clientId : null;
  const tabs = [['health', 'SEO health', 'shield'], ['analytics', 'Analytics', 'chart'], ['skills', 'Skills', 'sparkles'], ['playground', 'Playground', 'send']];
  el.innerHTML = `<div class="page-head"><div><div class="page-title">SEO tools</div><div class="page-desc">Scores, analytics, skills and the playground for every client. Work always runs on the client you pick, inside its approval setting and AI limits.</div></div></div>
    <div class="card" style="margin-bottom:1rem"><div class="card-content" style="padding-top:1rem">${dataTable(['Client', 'SEO score', 'Change', 'Last audit', ''], clients.map((c) => [
      `<b>${esc(c.name)}</b><div class="hint mono" style="margin:0">${esc(c.wp_url ?? 'No site')}</div>`,
      c.score == null ? '<span class="hint">No audit</span>' : `<span class="score-pill tone-${scoreTone(c.score)}">${c.score}</span>`,
      c.score != null && c.prev != null ? `${c.score - c.prev >= 0 ? '+' : ''}${c.score - c.prev}` : '—',
      c.at ? day(c.at) : '—',
      `<button class="btn ${c.id === cur ? 'btn-primary' : 'btn-outline'} btn-sm" data-pick="${esc(c.id)}">${c.id === cur ? 'Open' : 'Work on this'}</button>`,
    ]), { numeric: [1, 2] })}</div></div>
    ${cur ? `<div class="tabs-list" style="margin-bottom:1rem">${tabs.map(([k, l, ic]) => `<button class="tabs-trigger ${k === (tab || 'health') ? 'active' : ''}" data-t="${k}">${icon(ic)}${l}</button>`).join('')}</div><div id="toolBody"></div>` : ''}`;
  $$('[data-pick]', el).forEach((b) => b.addEventListener('click', () => go(`#/seo/${b.dataset.pick}/${tab || 'health'}`)));
  $$('[data-t]', el).forEach((b) => b.addEventListener('click', () => go(`#/seo/${cur}/${b.dataset.t}`)));
  if (!cur) return;
  const body = $('#toolBody', el);
  const T = seoCtxAgency(cur);
  const t = tab || 'health';
  if (t === 'analytics') return renderAnalyticsPage(body, T);
  if (t === 'skills') return renderSkillsPage(body, T, { noHead: true });
  if (t === 'playground') return renderPlayground(body, T, { noHead: true });
  return renderSeoHealth(body, T);
}
