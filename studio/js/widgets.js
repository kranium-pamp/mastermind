// Widget preview renderers. One faithful, compact preview per type built from
// the same payload shapes the Android client consumes (/widgets/data).

export const TYPE_GLYPH = {
  connection: '⇄', actions: '⚡', fleet: '⇉', system: '▤', pm2: '◎', docker: '⬡',
  media: '♪', clip: '⎘', notifications: '◔', processes: '◈', clock: '◷',
  homelab: '⌂', status: '●',
};
export const TYPE_ACCENT_KEY = {
  connection: 'accent', actions: 'accent', fleet: 'net', system: 'ram', pm2: 'net',
  docker: 'disk', media: 'accent', clip: 'disk', notifications: 'ram', processes: 'cpu', clock: 'accent',
  homelab: 'net', status: 'accent',
};
export const SWATCHES = ['#FF4D8F', '#22D3EE', '#6EE7A0', '#FFB454', '#B79CFF', '#A9C7FF', '#FF6B7A', '#F8FAFC'];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function glyphFor(w) { return w.icon || TYPE_GLYPH[w.type] || '▦'; }
export function accentFor(w, tokens) {
  return w.color || tokens?.[TYPE_ACCENT_KEY[w.type] || 'accent'] || tokens?.accent || '#FF4D8F';
}

// ------------------------------------------------------------------ format --
export function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
export function fmtAge(ts) {
  const diff = Math.max(0, Date.now() - Number(ts || 0)) / 1000;
  if (!Number.isFinite(diff) || diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
export function fmtPct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n >= 100 ? `${Math.round(n)}%` : `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}
function clockNow() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const date = d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  return { hhmm: `${hh}:${mm}`, ss, date };
}

// ------------------------------------------------------------------- atoms --
function eyebrow(w, extra = '') {
  return `<div class="weyebrow"><span class="g">${esc(glyphFor(w))}</span><span class="we-title">${esc(w.title)}${extra}</span></div>`;
}
function bar(frac, tint) {
  const pct = Math.max(0, Math.min(1, Number(frac) || 0)) * 100;
  return `<div class="pillbar" style="--bar:${esc(tint)}"><i style="width:${pct.toFixed(1)}%"></i></div>`;
}
function avatar(name, cls = '') {
  const ch = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  return `<span class="avatar ${cls}">${esc(ch)}</span>`;
}
function sparkline(values) {
  const vals = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite);
  if (vals.length < 2) return '';
  const W = 100, H = 28, pad = 2.5;
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, H - pad - ((v - min) / span) * (H - pad * 2)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${line} L${W} ${H} L0 ${H} Z"/><path class="line" d="${line}"/></svg>`;
}
function emptyState(w, title, sub) {
  return `${eyebrow(w)}<div class="wval">—</div><div class="wsub">${esc(sub || title)}</div>`;
}

// --------------------------------------------------------------- renderers --
function renderConnection(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return `${eyebrow(w)}<div class="wrow"><span class="dot off"></span><span class="wval">OFFLINE</span></div><div class="wsub">no link data</div>`;
  const online = !!o.online;
  return `${eyebrow(w)}
    <div class="wrow" style="gap:7px"><span class="dot${online ? '' : ' off'}"></span><span class="wval">${online ? 'ONLINE' : 'OFFLINE'}</span></div>
    <div class="wsub">${esc(o.device || '—')} · v${esc(o.app_version || '—')}</div>
    <div class="wsub w-hide-narrow">${esc(o.hub || 'mind.kranium.me')}</div>`;
}

function renderActions(w, d) {
  const arr = Array.isArray(d) ? d : [];
  if (!arr.length) return `${eyebrow(w)}<div class="wsub">No actions yet</div><div class="wsub w-hide-narrow">add them in the app</div>`;
  const max = w.h >= 2 ? 8 : (w.w >= 4 ? 3 : w.w === 3 ? 2 : 1);
  const shown = arr.slice(0, max);
  const more = arr.length - shown.length;
  return `${eyebrow(w)}
    <div class="wfill"><div class="pills">${shown.map(a => `<span class="pill${a.destructive ? ' danger' : ''}">${a.destructive ? '⚠ ' : ''}${esc(a.label)}</span>`).join('')}${more > 0 ? `<span class="pill">+${more}</span>` : ''}</div></div>`;
}

function renderFleet(w, d) {
  const arr = Array.isArray(d) ? d : null;
  if (!arr) return emptyState(w, 'Fleet', 'fleet unavailable');
  const online = arr.filter(x => x.online).length;
  const maxRows = w.h === 1 ? 1 : w.h === 2 ? 3 : 5;
  const rows = arr.slice(0, maxRows).map(dev => `
    <div class="wrow">
      ${avatar(dev.id)}
      <div class="wcol"><span class="wname">${esc(dev.id)}</span><span class="wmeta" style="color:${dev.online ? 'var(--t-net)' : 'var(--t-muted)'}">${dev.online ? 'online' : 'offline'}</span></div>
      ${Number.isFinite(dev.battery) ? `<span class="wstrong w-hide-narrow">${Math.round(dev.battery)}%</span>` : ''}
    </div>`).join('');
  return `${eyebrow(w)}
    <div class="wval">${online}/${arr.length} <small>ONLINE</small></div>
    <div class="wfill" style="gap:5px">${rows}</div>`;
}

function renderSystem(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return emptyState(w, 'System', 'rig telemetry unavailable');
  const mem = Number.isFinite(Number(o.mem_used_pct)) ? Number(o.mem_used_pct) : null;
  const disk = Number.isFinite(Number(o.disk_used_pct)) ? Number(o.disk_used_pct) : null;
  const up = Number.isFinite(Number(o.uptime_s)) ? fmtUptime(o.uptime_s) : '';
  const rows = [];
  if (mem !== null) rows.push({ k: 'RAM', v: fmtPct(mem), f: mem / 100, tint: 'var(--t-ram)' });
  if (disk !== null) rows.push({ k: 'DISK', v: fmtPct(disk), f: disk / 100, tint: 'var(--t-disk)' });
  const showRows = w.h === 1 ? rows.slice(0, 1) : rows;
  const hist = o.history?.mem;
  return `${eyebrow(w)}
    <div class="wrow" style="align-items:baseline;gap:6px">
      <span class="wval">${mem !== null ? fmtPct(mem) : '—'}</span>
      <span class="wsub" style="margin-left:auto">${up ? 'up ' + esc(up) : ''}</span>
    </div>
    <div class="wfill" style="gap:${w.h === 1 ? '5px' : '8px'}">
      ${showRows.map(r => `<div class="wrow" style="gap:7px"><span class="wk" style="width:30px">${r.k}</span><span class="wsub" style="flex:1;text-align:right;color:var(--t-text);font-weight:600">${esc(r.v)}</span></div>${bar(r.f, r.tint)}`).join('')}
      ${w.h >= 2 ? `<div class="w-hide-short" style="margin-top:auto"><div class="wk" style="margin-bottom:3px">MEMORY · LAST 2.5 MIN</div>${sparkline(hist)}</div>` : ''}
    </div>`;
}

function renderPm2(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return emptyState(w, 'PM2', 'pm2 unavailable');
  const names = Array.isArray(o.names) ? o.names : [];
  const total = Number(o.total) || 0;
  const online = Number(o.online) || 0;
  const preview = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  return `${eyebrow(w)}
    <div class="wval">${online}/${total} <small>UP</small></div>
    <div class="wsub w-hide-narrow">${esc(preview || 'no processes')}</div>
    <div style="margin-top:auto">${bar(total > 0 ? online / total : 0, 'var(--t-net)')}</div>`;
}

function renderDocker(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return emptyState(w, 'Docker', 'docker unavailable');
  const total = Number(o.total) || 0;
  const running = Number(o.running) || 0;
  return `${eyebrow(w)}
    <div class="wval">${running}/${total}</div>
    <div class="wsub w-hide-narrow">containers running</div>
    <div style="margin-top:auto">${bar(total > 0 ? running / total : 0, 'var(--t-disk)')}</div>`;
}

function renderMedia(w, d) {
  const arr = Array.isArray(d) ? d : [];
  const m = arr[0];
  if (!m) return `${eyebrow(w)}<div class="wsub" style="font-size:13px;color:var(--t-text)">Nothing playing</div><div class="wsub w-hide-narrow">no device reports media</div>`;
  const playing = !!m.playing;
  const meta = [m.artist, m.app, m.device].filter(Boolean).join(' · ');
  return `${eyebrow(w)}
    <div class="wrow" style="gap:10px">
      <span class="art">♪</span>
      <div class="wcol" style="gap:3px"><span class="wname" style="font-size:12.5px;font-weight:650">${esc(m.title || '—')}</span><span class="wmeta">${esc(meta)}</span></div>
      <span class="playbtn w-hide-narrow">${playing ? '❚❚' : '▶'}</span>
    </div>
    <div class="wfill" style="justify-content:flex-end;gap:6px">
      ${bar(0.34, 'var(--w-accent)')}
      ${w.h >= 2 ? `<div class="wrow w-hide-short" style="justify-content:center;gap:22px;color:var(--t-text);font-size:14px;opacity:.9"><span>⏮</span><span>⏭</span></div>` : ''}
    </div>`;
}

function renderClip(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return `${eyebrow(w)}<div class="wsub" style="font-size:13px;color:var(--t-text)">No clips yet</div><div class="wsub w-hide-narrow">the fleet pushes them as devices copy</div>`;
  const text = o.text || (o.has_image ? 'image' : '—');
  const meta = `${o.pinned ? 'pinned · ' : ''}${o.from || '?'} · ${fmtAge(o.ts)}${o.has_image ? ' · image' : ''}`;
  return `${eyebrow(w)}
    <div class="clip-text" style="flex:1">${esc(text)}</div>
    <div class="wsub">${esc(meta)}</div>`;
}

function renderNotifications(w, d) {
  const arr = Array.isArray(d) ? d : [];
  if (!arr.length) return `${eyebrow(w)}<div class="wsub" style="font-size:13px;color:var(--t-text)">No notifications</div><div class="wsub w-hide-narrow">mirrored notifications land here</div>`;
  const maxRows = w.h === 1 ? 2 : w.h === 2 ? 3 : 4;
  const rows = arr.slice(0, maxRows).map(n => `
    <div class="notif-row">
      ${avatar(n.app || '?', 'sm')}
      <div class="wcol"><span class="wname">${esc(n.title || n.app || 'notification')}</span><span class="wmeta w-hide-narrow">${esc(n.app || '?')} · ${esc(n.from || '?')}</span></div>
    </div>`).join('');
  const more = arr.length > maxRows ? `<div class="wmeta">+${arr.length - maxRows} more</div>` : '';
  return `${eyebrow(w)}<div class="wfill" style="gap:0">${rows}${more}</div>`;
}

function renderProcesses(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  const arr = Array.isArray(o?.items) ? o.items : null;
  if (!arr || !arr.length) return emptyState(w, 'Processes', 'ps unavailable');
  const maxRows = w.h === 1 ? 2 : w.h === 2 ? 4 : 6;
  const maxCpu = Math.max(0.01, ...arr.map(p => Number(p.cpu) || 0));
  const items = arr.slice(0, maxRows);
  const truncated = arr.length > items.length;
  const hist = o.history?.cpu;
  const twoCol = w.w >= 3 && w.h >= 2;
  const showSpark = hist?.length > 1 && !(twoCol && w.h === 2);
  const body = twoCol
    ? `<div class="tiles">${items.map(p => `
        <div class="tile">
          <div class="proc-top">${avatar(p.name)}<span class="wname">${esc(p.name)}</span></div>
          <div class="wrow" style="align-items:baseline"><span class="wmeta">${p.count > 1 ? '×' + p.count : ''}</span><span class="wstrong" style="margin-left:auto">${Number(p.cpu).toFixed(1)}%</span></div>
          ${bar((Number(p.cpu) || 0) / maxCpu, 'var(--w-accent)')}
        </div>`).join('')}</div>`
    : `<div class="wfill" style="gap:6px">${items.map(p => `
        <div class="proc-row">
          <div class="proc-top">${avatar(p.name, 'sm')}<span class="wname" style="flex:1">${esc(p.name)}</span><span class="wstrong">${Number(p.cpu).toFixed(1)}%</span></div>
          ${bar((Number(p.cpu) || 0) / maxCpu, 'var(--w-accent)')}
        </div>`).join('')}</div>`;
  return `${eyebrow(w)}
    <div class="wrow" style="gap:6px">
      <span class="wval" style="font-size:${w.w >= 3 ? 22 : 18}px">${arr.length} <small>PROCS</small></span>
      ${w.h >= 2 && w.w >= 3 ? `<span class="wsub" style="margin-left:auto">${truncated ? `+${arr.length - items.length} more` : `CPU ${Number(o.total_cpu || 0).toFixed(1)}%`}</span>` : ''}
    </div>
    ${showSpark ? sparkline(hist) : ''}
    ${body}`;
}

function renderClock(w) {
  const { hhmm, ss, date } = clockNow();
  return `${eyebrow(w)}
    <div class="clockrow"><span class="clockval">${hhmm}</span><span class="clocksec">${ss}</span></div>
    <div class="wsub">${esc(date)}</div>`;
}

// ------------------------------------------------- Task 3.14: homelab/status --
// Mirrors the Android renderers: status line, 4 stat tiles, docker/pm2/pihole
// rows, service dots and a backups line — built from the /widgets/data shapes.
const HOMELAB_AMBER = '#FFB454';
function homelabStatusColor(st) {
  return st === 'ok' ? 'var(--t-net)' : st === 'bad' ? 'var(--t-accent)' : HOMELAB_AMBER;
}
function homelabPct(v) {
  return (v === null || v === undefined || !Number.isFinite(Number(v))) ? '—' : fmtPct(Number(v));
}
function homelabAgeH(h) {
  const n = Number(h);
  if (!Number.isFinite(n)) return '—';
  return n >= 24 ? `${(n / 24).toFixed(1)}d` : `${n.toFixed(1)}h`;
}

function renderHomelab(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o || !o.machine) return emptyState(w, 'Homelab', 'homelab probes unavailable');
  const m = o.machine || {};
  const probs = Array.isArray(o.problems) ? o.problems : [];
  const st = o.status === 'ok' ? 'ok' : o.status === 'bad' ? 'bad' : 'warn';
  const col = homelabStatusColor(st);
  const statusText = st === 'ok' ? '✓ All good'
    : `⚠ ${probs.length || 1} problem${probs.length === 1 ? '' : 's'}`;
  const stopped = x => (x && Array.isArray(x.stopped) && x.stopped.length) ? x.stopped.join(', ') : '';
  const tile = (k, v) => `<div class="tile" style="padding:5px 6px;gap:2px"><div class="wk" style="font-size:8.5px">${k}</div><div class="wstrong" style="font-size:13px">${esc(v)}</div></div>`;
  const row = (k, v, extra, tint) => `<div class="wrow" style="gap:6px">
      <span class="wk" style="font-size:8.5px;width:46px">${k}</span>
      <span class="wstrong" style="font-size:11px${tint ? `;color:${tint}` : ''}">${esc(v)}</span>
      <span class="wsub" style="flex:1;text-align:right;font-size:9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(extra || '')}</span>
    </div>`;
  const lines = [];
  lines.push(`<div class="wrow" style="gap:6px">
      <span class="wstrong" style="font-size:12px;color:${col}">${esc(statusText)}</span>
      <span class="wsub" style="margin-left:auto">${esc(m.hostname || '')}</span>
    </div>`);
  lines.push(`<div class="tiles" style="grid-template-columns:repeat(4,minmax(0,1fr));gap:5px">
      ${tile('TEMP', m.temp_c != null ? `${Math.round(Number(m.temp_c))}°` : '—')}
      ${tile('CPU', homelabPct(m.cpu_pct))}
      ${tile('RAM', homelabPct(m.mem_used_pct))}
      ${tile('DISK', homelabPct(m.disk_used_pct))}
    </div>`);
  if (o.docker) lines.push(row('DOCKER', `${o.docker.running}/${o.docker.total}`, stopped(o.docker)));
  if (o.pm2) lines.push(row('PM2', `${o.pm2.online}/${o.pm2.total}`, stopped(o.pm2)));
  if (o.pihole) {
    const on = !!o.pihole.blocking;
    lines.push(row('PIHOLE', fmtPct(o.pihole.blocked_pct), on ? 'BLOCKING ON' : 'BLOCKING OFF',
      on ? null : HOMELAB_AMBER));
  }
  const svc = Array.isArray(o.services) ? o.services : [];
  if (svc.length) {
    lines.push(`<div class="wrow" style="gap:6px;flex-wrap:wrap">
      <span class="wk" style="font-size:8.5px">SERVICES</span>
      ${svc.slice(0, 7).map(s => `<span class="wrow" style="gap:3px">
        <span class="dot${s.up ? '' : ' off'}"${s.up ? '' : ' style="background:var(--t-accent);box-shadow:none"'}></span>
        <span class="wsub" style="font-size:9px${s.up ? '' : ';color:var(--t-accent)'}">${esc(s.name)}</span>
        ${s.up ? '' : `<span class="wsub" style="font-size:8px">${Number(s.ms) || 0}ms</span>`}
      </span>`).join('')}
    </div>`);
  }
  const bks = Array.isArray(o.backups) ? o.backups : [];
  if (bks.length) {
    const stale = bks.some(b => Number(b.age_h) > 48);
    lines.push(row('BACKUPS', '', bks.map(b => `${b.name} ${homelabAgeH(b.age_h)}`).join(' · '),
      stale ? HOMELAB_AMBER : null));
  }
  return `${eyebrow(w)}<div class="wfill" style="gap:5px">${lines.join('')}</div>`;
}

function renderStatus(w, d) {
  const o = d && typeof d === 'object' ? d : null;
  if (!o) return emptyState(w, 'Status', 'status unavailable');
  const st = o.status === 'ok' ? 'ok' : o.status === 'bad' ? 'bad' : 'warn';
  const col = homelabStatusColor(st);
  const count = Number(o.problems_count) || 0;
  const mini = (k, v) => `<div class="wcol" style="gap:1px"><span class="wk" style="font-size:8px">${k}</span><span class="wstrong" style="font-size:12px">${esc(v)}</span></div>`;
  return `${eyebrow(w)}
    <div class="wrow" style="gap:7px">
      <span class="dot${st === 'ok' ? '' : ' off'}"${st === 'ok' ? '' : ` style="background:${col};box-shadow:none"`}></span>
      <span class="wstrong" style="font-size:13px">${esc(o.hostname || 'rig')}</span>
      <span class="wsub" style="margin-left:auto;font-weight:700;color:${col}">${st === 'ok' ? 'OK' : `⚠ ${count || 1}`}</span>
    </div>
    <div class="wrow" style="gap:10px;margin-top:auto">
      ${mini('TEMP', o.temp_c != null ? `${Math.round(Number(o.temp_c))}°` : '—')}
      ${mini('CPU', homelabPct(o.cpu_pct))}
      ${mini('RAM', homelabPct(o.mem_used_pct))}
      ${mini('DISK', homelabPct(o.disk_used_pct))}
    </div>`;
}

export function renderWidgetInner(w, data, tokens) {
  switch (w.type) {
    case 'connection': return renderConnection(w, data);
    case 'actions': return renderActions(w, data);
    case 'fleet': return renderFleet(w, data);
    case 'system': return renderSystem(w, data);
    case 'pm2': return renderPm2(w, data);
    case 'docker': return renderDocker(w, data);
    case 'media': return renderMedia(w, data);
    case 'clip': return renderClip(w, data);
    case 'notifications': return renderNotifications(w, data);
    case 'processes': return renderProcesses(w, data);
    case 'clock': return renderClock(w, tokens);
    case 'homelab': return renderHomelab(w, data);
    case 'status': return renderStatus(w, data);
    default: return `${eyebrow(w)}<div class="wval">?</div><div class="wsub">unsupported widget type</div>`;
  }
}

const HANDLE_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M10.5 2v8.5H2M10.5 6.5V10.5H6.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function widgetCardHtml(w, { data, tokens, selected = false, interactive = true } = {}) {
  const accent = accentFor(w, tokens);
  return `<div class="wcard${selected ? ' selected' : ''}" data-id="${esc(w.id)}" data-type="${esc(w.type)}" data-w="${w.w}" data-h="${w.h}"
    style="--w:${w.w};--h:${w.h};--w-accent:${esc(accent)}"${interactive ? ' role="button" tabindex="0"' : ''} aria-label="${esc(w.title)} widget">
    <span class="size-badge">${w.w} × ${w.h}</span>
    ${renderWidgetInner(w, data, tokens)}
    ${interactive ? `<span class="w-handle" data-handle="1" title="Drag to resize">${HANDLE_SVG}</span>` : ''}
  </div>`;
}

export function emptyPageHtml(page) {
  return `<div class="wempty"><span class="we-ico">＋</span><strong>${esc(page?.name || 'This page')} is empty</strong><span>Pick a widget from the palette<br>or drag one onto the phone.</span></div>`;
}

export { esc };
