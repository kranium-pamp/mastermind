// DOM layer: top bar, palette, phone canvas, inspector, theme drawer, YAML tab.
import {
  S, setOnChange, emit, loadAll, save, undo, redo, canUndo, canRedo, isDirty, pushUndo,
  selectWidget, deleteWidget, duplicateWidget, updateWidget, updateWidgetConfig,
  setWidgetSize, setWidgetPage, setActivePage, addPage, updatePage, deletePage,
  setActiveTheme, setThemeToken, resetThemeDraft, saveThemeAs, updateCustomTheme, deleteCustomTheme,
  activeTokens, activeThemeName, isCustomTheme, themeById,
  setView, setPreview, openDrawer, closeDrawer, setSheet, setPaletteQuery, loadYaml, setYamlText,
  applyYaml, applyTemplate, widgetsOnPage, getWidget, pollData, errorMessage,
  validateYamlLocally,
} from './store.js';
import { bus, toast } from './bus.js';
import {
  TYPE_GLYPH, SWATCHES, glyphFor, accentFor, renderWidgetInner, widgetCardHtml, emptyPageHtml, esc,
} from './widgets.js';
import { attachStage, attachPalette, isDragging } from './grid.js';

// ------------------------------------------------------------------- icons --
const svg = inner => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const I = {
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  code: svg('<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>'),
  eye: svg('<path d="M2.5 12S6.5 5.5 12 5.5 21.5 12 21.5 12 17.5 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  save: svg('<path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><path d="M7 3v6h9M7 21v-7h10v7"/>'),
  palette: svg('<circle cx="12" cy="12" r="9"/><circle cx="8.3" cy="10" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.4" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.7" cy="10" r="1.1" fill="currentColor" stroke="none"/><path d="M12 21a3 3 0 010-6h1.6a2 2 0 002-2"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>'),
  pencil: svg('<path d="M4 20h4L18.5 9.5l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 012-2h9"/>'),
  widgets: svg('<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>'),
  layers: svg('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
  download: svg('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 20h16"/>'),
  upload: svg('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 20h16"/>'),
  refresh: svg('<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 5v6h-6"/>'),
  check: svg('<path d="M4.5 12.5l5 5L20 6.5"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 6.1A10 10 0 0112 6c5.5 0 9.5 6 9.5 6a17 17 0 01-2.7 3.4M6.2 7.7A17 17 0 002.5 12s4 6 9.5 6a9.6 9.6 0 004.2-1"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/>'),
};

// ------------------------------------------------------------------ helpers --
const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

let els = {};
let lastSelection = null;
let bootRetryBound = false;

// -------------------------------------------------------------------- boot --
function renderBoot() {
  const boot = $('boot');
  if (!boot) return;
  if (S.ready) { boot.classList.add('hidden'); return; }
  if (!S.error) return;
  boot.classList.remove('hidden');
  boot.classList.add('error');
  boot.innerHTML = `<div class="boot-mark">◆</div>
    <div class="boot-text"><strong>Couldn’t open Studio</strong><br>${esc(errorMessage(S.error))}<br><br>
    Open <strong>Studio</strong> from the Mastermind app (Settings → Open Studio) for a fresh link, or add the session token to the URL as <code>#t=…</code>.</div>
    <button class="btn" id="bootRetry">${I.refresh}<span>Retry</span></button>`;
  if (!bootRetryBound) {
    bootRetryBound = true;
    boot.addEventListener('click', e => {
      if (e.target.closest('#bootRetry')) { S.error = null; emit(); loadAll(); }
    });
  }
}

// ------------------------------------------------------------------ topbar --
function themeOptionsHtml() {
  const opt = t => `<option value="${esc(t.id)}"${t.id === S.activeTheme ? ' selected' : ''}>${esc(t.name)}</option>`;
  let html = S.themes.builtins.map(opt).join('');
  if (S.themes.custom.length) html += `<optgroup label="Custom">${S.themes.custom.map(t => opt({ id: 'custom:' + t.id, name: t.name })).join('')}</optgroup>`;
  if (!S.themes.builtins.some(t => t.id === S.activeTheme) && !isCustomTheme(S.activeTheme)) html += opt({ id: S.activeTheme, name: S.activeTheme });
  return html;
}

function renderTopbar() {
  const dirty = isDirty();
  const tabs = S.pages.map(p => {
    const active = p.id === S.activePage;
    return `<div class="tab${active ? ' active' : ''}" role="tab" tabindex="0" aria-selected="${active}" data-act="page" data-id="${p.id}" title="${esc(p.name)}">
      <span class="tab-ico">${esc(p.icon || '·')}</span><span class="tab-name">${esc(p.name)}</span>
      ${active ? `<span class="tab-acts">
        <button class="tab-act" data-act="rename-page" data-id="${p.id}" title="Rename page" aria-label="Rename page">${I.pencil}</button>
        <button class="tab-act" data-act="delete-page" data-id="${p.id}" title="Delete page" aria-label="Delete page">${I.trash}</button>
      </span>` : ''}
    </div>`;
  }).join('');
  els.topbar.innerHTML = `
    <div class="brand">
      <div class="brand-mark">◆</div>
      <div class="brand-text"><span class="brand-eyebrow">Mastermind</span><span class="brand-name">Studio</span></div>
    </div>
    <nav class="tabs" role="tablist" aria-label="Pages">${tabs}<button class="tab-add" data-act="add-page" title="Add page" aria-label="Add page">${I.plus}</button></nav>
    <div class="actions">
      <button class="btn ghost only-narrow" data-act="palette" title="Widgets">${I.widgets}<span class="lbl">Widgets</span></button>
      <div class="select-wrap"><select class="select" id="themeSelect" aria-label="Theme">${themeOptionsHtml()}</select></div>
      <button class="btn icon" data-act="theme" title="Theme editor" aria-label="Theme editor">${I.palette}</button>
      <span class="divider md-hide"></span>
      <button class="btn icon md-hide" data-act="undo"${canUndo() ? '' : ' disabled'} title="Undo (Ctrl/⌘ Z)" aria-label="Undo">${I.undo}</button>
      <button class="btn icon md-hide" data-act="redo"${canRedo() ? '' : ' disabled'} title="Redo (Ctrl/⌘ Shift Z)" aria-label="Redo">${I.redo}</button>
      <button class="btn icon${S.view === 'yaml' ? ' active' : ''}" data-act="yaml" title="YAML document" aria-label="YAML document">${I.code}</button>
      <button class="btn icon${S.preview ? ' active' : ''}" data-act="preview" title="Preview" aria-label="Preview">${I.eye}</button>
      <span class="divider md-hide"></span>
      ${dirty ? `<span class="dirty-dot md-hide" title="Unsaved changes"></span>` : ''}
      <button class="btn${dirty || S.saving ? ' primary' : ''} keep-lbl" data-act="save"${S.saving ? ' disabled' : ''} title="Save to hub (Ctrl/⌘ S)">${dirty || S.saving ? I.save : I.check}<span class="lbl">${S.saving ? 'Saving…' : (dirty ? 'Save' : 'Saved')}</span></button>
    </div>`;
}

// ----------------------------------------------------------------- palette --
function renderPalette() {
  const q = S.paletteQuery.trim().toLowerCase();
  const types = S.types.filter(t => !q
    || t.name.toLowerCase().includes(q) || String(t.type).includes(q)
    || String(t.description || '').toLowerCase().includes(q) || String(t.requires || '').toLowerCase().includes(q));
  const list = types.map(t => `
    <button class="pal-item" data-type="${esc(t.type)}" title="${esc(t.description || t.name)} · ${esc(t.requires || '')}">
      <span class="pal-glyph">${esc(TYPE_GLYPH[t.type] || '▦')}</span>
      <span class="pal-text"><span class="pal-name">${esc(t.name)}</span><span class="pal-req">${esc(t.requires || t.description || '')}</span></span>
    </button>`).join('');
  const templates = S.templates.map(t => {
    const pages = Array.isArray(t.pages) ? t.pages.length : 0;
    const ws = Array.isArray(t.widgets) ? t.widgets.length : 0;
    return `<div class="tpl">
      <div class="tpl-name">${esc(t.name)}</div>
      <div class="tpl-meta">${pages} page${pages === 1 ? '' : 's'} · ${ws} widget${ws === 1 ? '' : 's'}</div>
      <div class="tpl-desc">${esc(t.description || '')}</div>
      <div class="tpl-acts">
        <button class="btn small" data-act="tpl-append" data-id="${esc(t.id)}" title="Append this template after your pages">Append</button>
        <button class="btn small" data-act="tpl-replace" data-id="${esc(t.id)}" title="Replace the dashboard with this template">Replace</button>
      </div>
    </div>`;
  }).join('');
  els.palette.innerHTML = `
    <div class="sheet-grip"></div>
    <div class="sheet-head"><span class="sheet-title">Widgets</span><button class="sheet-close" data-act="close-sheets" aria-label="Close palette">${I.x}</button></div>
    <div class="pane-section">
      <div class="pane-title"><span>Widgets</span><span class="count">${S.types.length} types</span></div>
      <div class="search">${I.search}<input class="input" id="palSearch" type="search" placeholder="Search widgets…" value="${esc(S.paletteQuery)}" autocomplete="off" aria-label="Search widget types"></div>
      <div class="pal-list">${list || `<div class="pal-empty">No widget type matches “${esc(S.paletteQuery)}”.</div>`}</div>
      <div class="pal-hint">Tap or drag a type onto the phone to add it to <strong>${esc(S.pages.find(p => p.id === S.activePage)?.name || 'this page')}</strong>.</div>
    </div>
    <div class="pane-divider"></div>
    <div class="pane-section">
      <div class="pane-title"><span>Templates</span><span class="count">${S.templates.length}</span></div>
      ${templates || '<div class="pal-empty">No templates on the hub.</div>'}
    </div>`;
  const search = $('palSearch');
  if (search && S.paletteQuery) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
}

// ------------------------------------------------------------------- stage --
function applyThemeToScreen(el, t) {
  el.style.setProperty('--t-bg', t.bg);
  el.style.setProperty('--t-glow-a', t.glowA);
  el.style.setProperty('--t-glow-b', t.glowB);
  el.style.setProperty('--t-card', t.card);
  el.style.setProperty('--t-card-tint', t.cardTint);
  el.style.setProperty('--t-border', t.border);
  el.style.setProperty('--t-text', t.text);
  el.style.setProperty('--t-muted', t.muted);
  el.style.setProperty('--t-accent', t.accent);
  el.style.setProperty('--t-cpu', t.cpu);
  el.style.setProperty('--t-ram', t.ram);
  el.style.setProperty('--t-net', t.net);
  el.style.setProperty('--t-disk', t.disk);
  el.style.setProperty('--t-blur', t.blur);
  el.style.setProperty('--t-radius', t.radius);
  el.style.setProperty('--t-glass', (Number(t.glass) / 100).toFixed(2));
  el.dataset.shadow = t.shadow || 'soft';
  el.classList.toggle('is-light', luminance(t.bg) > 0.56);
}

function fitPhone() {
  const scroller = document.querySelector('.stage-scroll');
  const scaleEl = $('phoneScale');
  const frame = $('phoneFrame');
  if (!scroller || !scaleEl || !frame) return;
  const narrow = window.matchMedia('(max-width: 1099px)').matches;
  const availW = Math.max(120, scroller.clientWidth - (narrow ? 20 : 44));
  const availH = Math.max(160, scroller.clientHeight - (narrow ? 36 : 46));
  let s = Math.min(1, availW / 412, availH / 866);
  s = Math.max(0.45, s);
  frame.style.transform = `scale(${s})`;
  scaleEl.style.width = `${412 * s}px`;
  scaleEl.style.height = `${866 * s}px`;
  S.phoneScale = s;
}

function renderStage() {
  if (!els.stage) return;
  if (S.view === 'yaml') { renderYamlView(); return; }
  const page = S.pages.find(p => p.id === S.activePage) || S.pages[0];
  const tokens = activeTokens();
  const prevScroll = $('screenScroll')?.scrollTop || 0;
  const list = widgetsOnPage(page.id);
  const cards = list.length
    ? list.map(w => widgetCardHtml(w, { data: S.data[w.id], tokens, selected: w.id === S.selection, interactive: true })).join('')
    : emptyPageHtml(page);
  els.stage.innerHTML = `
    <div class="stage-scroll">
      <div class="stage-inner">
        <div class="phone-scale" id="phoneScale">
          <div class="phone-frame" id="phoneFrame">
            <div class="screen" id="screen">
              <div class="screen-bg"><div class="blobs"><i class="blob blob-a"></i><i class="blob blob-b"></i><i class="blob blob-c"></i></div></div>
              <div class="statusbar">
                <span>${nowHHMM()}</span>
                <span class="sb-right">
                  <span class="sb-bars"><i style="height:4px"></i><i style="height:6px"></i><i style="height:8px"></i><i style="height:10px"></i></span>
                  <span class="sb-batt"><i></i></span>
                </span>
              </div>
              <div class="screen-scroll" id="screenScroll">
                <div class="page-head">
                  <span class="page-eyebrow">${esc((page.icon ? page.icon + ' ' : '') + page.name)}</span>
                  <span class="page-count">${list.length} WIDGET${list.length === 1 ? '' : 'S'}</span>
                </div>
                <div class="wgrid" id="wgrid">${cards}</div>
              </div>
              <div class="screen-fade"></div>
            </div>
          </div>
        </div>
        <div class="stage-hint">Drag a card to reorder · corner handle to resize · click to edit</div>
        <button class="btn stage-exit" data-act="exit-preview">${I.eyeOff}<span>Exit preview</span></button>
      </div>
    </div>`;
  const screen = $('screen');
  if (screen) applyThemeToScreen(screen, tokens);
  const sc = $('screenScroll');
  if (sc) sc.scrollTop = prevScroll;
  fitPhone();
}

// ---------------------------------------------------------------- YAML view --
function renderYamlView() {
  const y = S.yaml;
  const err = y.error;
  els.stage.innerHTML = `
    <div class="stage-scroll">
      <div class="stage-inner" style="justify-content:flex-start">
        <div class="yaml-view">
          <div class="yaml-card">
            <div class="yaml-head">
              <div class="yh-title"><span class="dot-pink"></span>dashboard.yaml <span class="yh-sub">full document</span></div>
              <button class="btn small" data-act="yaml-reload" title="Reload from the hub">${I.refresh}<span>Reload</span></button>
              <button class="btn small" data-act="yaml-load" title="Load a local file">${I.upload}<span>Load file</span></button>
              <button class="btn small" data-act="yaml-download" title="Download .yaml">${I.download}<span>Download</span></button>
              <button class="btn small primary" data-act="yaml-apply" title="Apply to the hub (Ctrl/⌘ Enter)">${I.check}<span>Apply</span></button>
            </div>
            ${y.loading
              ? `<div class="yaml-loading">Loading dashboard.yaml…</div>`
              : `<textarea class="yaml-text" id="yamlText" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" aria-label="dashboard.yaml">${esc(y.text)}</textarea>`}
            ${err ? `<div class="yaml-error"><span>⚠</span><div><strong>${esc(err.message || 'Could not apply the document')}</strong>${err.path ? ` <code>${esc(err.path)}</code>` : ''}<br><span style="opacity:.8">No changes were applied. Fix the document and press Apply again.</span></div></div>` : ''}
          </div>
          <div class="yaml-side">
            <div class="help-card">
              <h4>How it works</h4>
              <p>The YAML is the <strong>full dashboard</strong>: theme, pages and widgets. <strong>Apply</strong> replaces what is on the hub atomically — widgets you leave out are deleted.</p>
              <p>Custom themes can travel in an optional top-level <code>themes:</code> map.</p>
            </div>
            <div class="help-card">
              <h4>Document shape</h4>
              <p><code>theme: phonebox</code><br><code>pages:</code> → <code>name</code>, <code>icon</code>, <code>widgets</code><br><code>widgets:</code> → <code>type</code>, <code>title</code>, <code>icon</code>, <code>color</code>, <code>size: {w, h}</code>, <code>config</code></p>
            </div>
            <div class="help-card">
              <h4>Shortcuts</h4>
              <ul>
                <li><strong>Apply</strong> — validate and write to the hub</li>
                <li><strong>Download</strong> — save the textarea as dashboard.yaml</li>
                <li><strong>Load file</strong> — open a local .yaml into the editor</li>
                <li><kbd>Ctrl/⌘ Enter</kbd> — apply</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

// --------------------------------------------------------------- inspector --
function renderInspector() {
  if (!els.inspector) return;
  const w = S.selection ? getWidget(S.selection) : null;
  if (!w) {
    const page = S.pages.find(p => p.id === S.activePage) || S.pages[0];
    const count = page ? widgetsOnPage(page.id).length : 0;
    els.inspector.innerHTML = `
      <div class="sheet-grip"></div>
      <div class="sheet-head"><span class="sheet-title">Inspector</span><button class="sheet-close" data-act="close-sheets" aria-label="Close inspector">${I.x}</button></div>
      <div class="pane-title"><span>Page</span><span class="count">${count} widget${count === 1 ? '' : 's'}</span></div>
      <div class="insp-card">
        <div class="field"><label class="label" for="pageName">Name</label><input class="input" id="pageName" data-page="name" maxlength="40" value="${esc(page.name)}" autocomplete="off"></div>
        <div class="field"><label class="label" for="pageIcon">Icon glyph <span class="opt">1–8 chars</span></label><input class="input" id="pageIcon" data-page="icon" maxlength="8" value="${esc(page.icon || '')}" placeholder="⌂" autocomplete="off"></div>
        <button class="btn danger small" data-act="delete-page" data-id="${page.id}"${S.pages.length <= 1 ? ' disabled' : ''}>${I.trash}<span>Delete page</span></button>
      </div>
      <div class="pane-title"><span>Inspector</span></div>
      <div class="empty-note">Select a widget on the phone to edit its title, glyph, colour and size.</div>
      <div class="insp-hint"><strong>Tips</strong><br>· Drag a card to reorder — a placeholder shows where it lands.<br>· Drag the bottom-right handle to resize (1–4 cols × 1–3 rows).<br>· Click or drag a widget type from the palette to add it.<br>· <kbd>Delete</kbd> removes · <kbd>Ctrl/⌘ Z</kbd> undo · <kbd>Ctrl/⌘ S</kbd> save.</div>`;
    return;
  }
  const def = S.typeMap.get(w.type) || { name: w.type, description: '', requires: '' };
  const cfg = w.config || {};
  const color = w.color || '';
  const extra = Object.keys(cfg).filter(k => k !== 'color' && k !== 'icon');
  const palette = [...SWATCHES];
  if (color && !palette.some(c => c.toUpperCase() === color.toUpperCase())) palette.unshift(color.toUpperCase());
  const swatches = palette.map(c => `<button class="swatch${color.toUpperCase() === c.toUpperCase() ? ' active' : ''}" data-act="swatch" data-color="${c}" style="background:${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('');
  els.inspector.innerHTML = `
    <div class="sheet-grip"></div>
    <div class="sheet-head"><span class="sheet-title">Inspector</span><button class="sheet-close" data-act="close-sheets" aria-label="Close inspector">${I.x}</button></div>
    <div class="insp-head">
      <span class="insp-glyph" style="color:${esc(color || 'var(--pink-soft)')}">${esc(glyphFor(w))}</span>
      <div style="min-width:0"><div class="insp-type">${esc(def.name)}</div><div class="insp-id">${esc(w.id)}</div></div>
      <span class="spacer"></span>
      <button class="btn icon small" data-act="duplicate-widget" title="Duplicate widget" aria-label="Duplicate widget">${I.copy}</button>
    </div>
    <div class="insp-card">
      <div class="field">
        <label class="label" for="inspTitle">Title</label>
        <input class="input" id="inspTitle" data-insp="title" maxlength="80" value="${esc(w.title)}" placeholder="${esc(def.name)}" autocomplete="off">
      </div>
      <div class="field">
        <label class="label" for="inspIcon">Icon glyph <span class="opt">1–8 chars</span></label>
        <input class="input" id="inspIcon" data-insp="icon" maxlength="8" value="${esc(w.icon || '')}" placeholder="${esc(TYPE_GLYPH[w.type] || 'auto')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="label">Colour <span class="opt">${color ? '' : 'type default'}</span></label>
        <div class="swatches">
          <button class="swatch auto${color ? '' : ' active'}" data-act="swatch" data-color="" title="Type default colour" aria-label="Use the type default colour">A</button>
          ${swatches}
        </div>
        <input class="input hex" data-insp="color" value="${esc(color.toUpperCase())}" placeholder="#RRGGBB · auto" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Hex colour">
      </div>
      <div class="field">
        <label class="label">Size <span class="opt">4-col grid</span></label>
        <div class="steppers">
          <div class="stepper">
            <button data-act="w-dec"${w.w <= 1 ? ' disabled' : ''} aria-label="Decrease width">−</button>
            <span class="sv"><b>${w.w}</b><span>${w.w === 1 ? 'col' : 'cols'}</span></span>
            <button data-act="w-inc"${w.w >= 4 ? ' disabled' : ''} aria-label="Increase width">+</button>
          </div>
          <div class="stepper">
            <button data-act="h-dec"${w.h <= 1 ? ' disabled' : ''} aria-label="Decrease height">−</button>
            <span class="sv"><b>${w.h}</b><span>${w.h === 1 ? 'row' : 'rows'}</span></span>
            <button data-act="h-inc"${w.h >= 3 ? ' disabled' : ''} aria-label="Increase height">+</button>
          </div>
        </div>
      </div>
      <div class="field">
        <label class="label" for="inspPage">Page</label>
        <select class="select" id="inspPage" data-insp="page" style="max-width:none;width:100%">
          ${S.pages.map(p => `<option value="${p.id}"${p.id === w.page ? ' selected' : ''}>${esc((p.icon ? p.icon + ' ' : '') + p.name)}</option>`).join('')}
        </select>
      </div>
      <details class="adv"${extra.length ? ' open' : ''}>
        <summary>Advanced config (JSON)</summary>
        <div class="adv-body">
          <textarea class="input" data-insp="config" spellcheck="false" rows="5" aria-label="Widget config JSON">${esc(JSON.stringify(cfg, null, 2))}</textarea>
          <div class="field-error" id="cfgError" hidden></div>
          <button class="btn small" data-act="apply-config">Apply config</button>
        </div>
      </details>
    </div>
    <div class="insp-foot"><button class="btn danger" data-act="delete-widget">${I.trash}<span>Delete widget</span></button></div>
    <div class="insp-hint">Drag the card to reorder · drag the corner handle to resize · <kbd>Delete</kbd> removes it · <kbd>Ctrl/⌘ Z</kbd> undo.</div>`;
}

// ------------------------------------------------------------- theme drawer --
const COLOR_TOKENS = [
  ['bg', 'Background'], ['glowA', 'Glow A'], ['glowB', 'Glow B'], ['card', 'Card'], ['border', 'Border'],
  ['text', 'Text'], ['muted', 'Muted'], ['accent', 'Accent'], ['cpu', 'CPU'], ['ram', 'RAM'], ['net', 'Net'], ['disk', 'Disk'],
];
const SLIDER_TOKENS = [['cardTint', 'Card tint', 0, 100], ['blur', 'Blur', 0, 80], ['radius', 'Radius', 4, 32], ['glass', 'Glass', 0, 100]];

function previewVars(t) {
  return `--tp-bg:${t.bg};--tp-glow-a:${t.glowA};--tp-glow-b:${t.glowB};--tp-card:${t.card};--tp-tint:${t.cardTint};--tp-border:${t.border};--tp-text:${t.text};--tp-muted:${t.muted};--tp-accent:${t.accent};--tp-ram:${t.ram};--tp-blur:${t.blur};--tp-radius:${t.radius};`;
}
function updateThemePreview() {
  const el = $('themePreview');
  if (!el) return;
  const t = activeTokens();
  el.setAttribute('style', previewVars(t));
  el.classList.toggle('is-light', luminance(t.bg) > 0.56);
}

function renderDrawer() {
  if (!els.drawer) return;
  const t = activeTokens();
  const custom = isCustomTheme(S.activeTheme);
  const nameDefault = custom ? (themeById(S.activeTheme)?.name || 'Custom') : `${activeThemeName()} copy`;
  const colorRows = COLOR_TOKENS.map(([key, label]) => `
    <div class="token-row">
      <span class="tk-label">${esc(label)}</span>
      <input type="color" data-token="${key}" value="${esc(t[key])}" aria-label="${esc(label)} colour">
      <input class="input hex" data-token-hex="${key}" value="${esc(String(t[key]).toUpperCase())}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${esc(label)} hex">
    </div>`).join('');
  const sliderRows = SLIDER_TOKENS.map(([key, label, lo, hi]) => {
    const pct = ((Number(t[key]) - lo) / (hi - lo)) * 100;
    return `<div class="slider-row">
      <span class="tk-label">${esc(label)}</span>
      <input type="range" min="${lo}" max="${hi}" step="1" value="${Number(t[key])}" data-token-range="${key}" style="--fill:${pct}%" aria-label="${esc(label)}">
      <span class="sval" data-token-num="${key}">${Number(t[key])}</span>
    </div>`;
  }).join('');
  els.drawer.innerHTML = `
    <div class="drawer-head">
      <div><div class="dh-title">Theme editor</div><div class="dh-sub">${esc(activeThemeName())} · ${custom ? 'custom' : 'built-in'}${S.themeDraftDirty ? ' · <span style="color:var(--amber)">unsaved</span>' : ''}</div></div>
      <span class="spacer"></span>
      <button class="btn icon" data-act="close-drawer" aria-label="Close theme editor">${I.x}</button>
    </div>
    <div class="drawer-body">
      <div class="theme-preview${luminance(t.bg) > 0.56 ? ' is-light' : ''}" id="themePreview" style="${previewVars(t)}">
        <i class="tp-blob a"></i><i class="tp-blob b"></i>
        <div class="tp-card"><span class="tp-eyebrow">MEMORY</span><span class="tp-val">61.4%</span><span class="tp-sub">RAM · up 3d 7h</span><div class="pillbar"><i style="width:61%"></i></div></div>
      </div>
      <div class="pane-section">
        <div class="pane-title"><span>Colours</span><span class="count">12 tokens</span></div>
        <div class="token-grid">${colorRows}</div>
      </div>
      <div class="pane-section">
        <div class="pane-title"><span>Surface</span></div>
        <div class="token-grid">${sliderRows}</div>
        <div class="slider-row" style="margin-top:2px">
          <span class="tk-label">Shadow</span>
          <div class="seg" style="grid-column:2 / -1">
            ${['soft', 'none', 'neumorph'].map(v => `<button data-token-seg="${v}" class="${t.shadow === v ? 'on' : ''}">${v}</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="pane-section">
        <div class="pane-title"><span>Save</span>${S.themeDraftDirty ? '<span class="count" style="color:var(--amber)">edited</span>' : ''}</div>
        <div class="theme-name-row"><input class="input" id="themeName" maxlength="40" value="${esc(nameDefault)}" placeholder="Theme name" autocomplete="off" aria-label="Theme name"></div>
        <div class="drawer-note">Changes preview live on the phone. Built-in themes are read-only — save your look as a custom theme to keep it.${custom ? '' : ''}</div>
        <button class="btn ghost small" data-act="theme-reset" style="align-self:flex-start">${I.refresh}<span>Reset to saved theme</span></button>
      </div>
    </div>
    <div class="drawer-foot">
      ${custom
        ? `<button class="btn primary" data-act="theme-update">${I.check}<span>Update theme</span></button>
           <button class="btn" data-act="theme-saveas">Save as new</button>
           <button class="btn icon danger" data-act="theme-delete" title="Delete custom theme" aria-label="Delete custom theme">${I.trash}</button>`
        : `<button class="btn primary" data-act="theme-saveas">${I.check}<span>Save as theme</span></button>`}
    </div>`;
}

// -------------------------------------------------------------- modal/toast --
function modal({ title, text = '', input = null, actions = [] }) {
  return new Promise(resolve => {
    const root = $('modalRoot');
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <h3>${esc(title)}</h3>
        ${text ? `<p>${text}</p>` : ''}
        ${input ? `<div class="field"><label class="label" for="modalInput">${esc(input.label || '')}</label><input class="input" id="modalInput" maxlength="${input.maxlength || 80}" placeholder="${esc(input.placeholder || '')}" value="${esc(input.value || '')}" autocomplete="off"></div>` : ''}
        <div class="modal-acts">${actions.map((a, i) => `<button class="btn${a.kind === 'primary' ? ' primary' : a.kind === 'danger' ? ' danger' : a.kind === 'ghost' ? ' ghost' : ''}" data-modal-act="${i}">${esc(a.label)}</button>`).join('')}</div>
      </div>`;
    root.classList.add('open');
    const inp = root.querySelector('#modalInput');
    const primaryIdx = actions.findIndex(a => a.kind === 'primary' || a.kind === 'danger');
    const finish = value => {
      document.removeEventListener('keydown', onKey, true);
      root.classList.remove('open');
      root.innerHTML = '';
      resolve(value === undefined || value === null ? null : { value, input: (inp?.value || '').trim() });
    };
    const onKey = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null); }
      else if (ev.key === 'Enter' && !(ev.target instanceof HTMLTextAreaElement)) {
        ev.preventDefault(); ev.stopPropagation();
        const idx = primaryIdx >= 0 ? primaryIdx : actions.length - 1;
        finish(actions[idx]?.value ?? null);
      }
    };
    root.querySelectorAll('[data-modal-act]').forEach(btn => btn.addEventListener('click', () => finish(actions[Number(btn.dataset.modalAct)].value)));
    root.addEventListener('pointerdown', ev => { if (ev.target === root) finish(null); }, { once: true });
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => {
      if (inp) { inp.focus(); inp.select(); }
      else root.querySelector('.modal .btn.primary, .modal .btn.danger')?.focus();
    }, 30);
  });
}
async function promptModal({ title, text, label, value = '', placeholder = '', maxlength = 40, confirm = 'Save' }) {
  const r = await modal({ title, text, input: { label, value, placeholder, maxlength }, actions: [{ label: 'Cancel', value: null, kind: 'ghost' }, { label: confirm, value: 'ok', kind: 'primary' }] });
  return r && r.value === 'ok' ? r.input : null;
}
async function confirmModal({ title, text, confirm = 'Continue', danger = false }) {
  const r = await modal({ title, text, actions: [{ label: 'Cancel', value: null, kind: 'ghost' }, { label: confirm, value: 'ok', kind: danger ? 'danger' : 'primary' }] });
  return !!(r && r.value === 'ok');
}

function onToast(ev) {
  const { message, kind = 'info', ms = 3200 } = ev.detail || {};
  if (!els.toasts) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const ico = kind === 'ok' ? '✓' : kind === 'error' ? '!' : '◆';
  el.innerHTML = `<span class="t-ico">${ico}</span><span>${esc(message)}</span>`;
  els.toasts.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
  while (els.toasts.children.length > 4) els.toasts.firstElementChild.remove();
}

// -------------------------------------------------------------- flows ------
async function flowAddPage() {
  const name = await promptModal({ title: 'New page', text: 'Pages are the tabs you swipe through on the phone.', label: 'Page name', placeholder: 'e.g. Media', maxlength: 40, confirm: 'Add page' });
  if (name) addPage(name);
}
async function flowRenamePage(id) {
  const p = S.pages.find(x => x.id === id);
  if (!p) return;
  const name = await promptModal({ title: 'Rename page', label: 'Page name', value: p.name, maxlength: 40, confirm: 'Rename' });
  if (name) updatePage(id, { name });
}
async function flowDeletePage(id) {
  const p = S.pages.find(x => x.id === id);
  if (!p) return;
  if (S.pages.length <= 1) { toast('The last page cannot be deleted', 'error'); return; }
  const count = widgetsOnPage(id).length;
  const ok = await confirmModal({
    title: `Delete “${p.name}”?`,
    text: `Its ${count} widget${count === 1 ? '' : 's'} move to the first remaining page. This is saved to the hub when you press Save — undo is available until then.`,
    confirm: 'Delete page', danger: true,
  });
  if (ok) deletePage(id);
}
async function flowTemplate(id, mode) {
  const tpl = S.templates.find(t => t.id === id);
  if (!tpl) return;
  const r = await modal({
    title: `Apply “${tpl.name}”?`,
    text: `<strong>Replace</strong> wipes the current pages and widgets and installs the template. <strong>Append</strong> adds its pages after yours. The template is applied to the hub immediately.`,
    actions: [
      { label: 'Cancel', value: null, kind: 'ghost' },
      { label: 'Append', value: 'append', kind: '' },
      { label: 'Replace', value: 'replace', kind: 'danger' },
    ],
  });
  if (r && r.value) await applyTemplate(id, r.value);
}
async function flowDeleteWidget() {
  if (!S.selection) return;
  deleteWidget(S.selection);
  toast('Widget deleted — undo with Ctrl/⌘ Z', 'info', 2600);
}

function downloadYaml() {
  const text = S.yaml.text || '';
  const blob = new Blob([text], { type: 'text/yaml;charset=utf-8' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = 'dashboard.yaml';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('Downloaded dashboard.yaml', 'ok');
}

async function flowYamlApply() {
  const ta = $('yamlText');
  const text = ta ? ta.value : S.yaml.text;
  setYamlText(text);
  const local = validateYamlLocally(text);
  if (local) { S.yaml.error = local; emit({ stage: true }); return; }
  if (isDirty()) {
    const ok = await confirmModal({ title: 'Apply YAML?', text: 'The YAML replaces the whole dashboard on the hub. Your unsaved layout changes will be discarded.', confirm: 'Apply YAML', danger: true });
    if (!ok) return;
  }
  await applyYaml(text);
}

// -------------------------------------------------------------- sheets ------
function applyChromeState() {
  document.body.classList.toggle('preview', !!S.preview);
  document.body.classList.toggle('view-yaml', S.view === 'yaml');
  if (S.preview && S.sheet) S.sheet = null;
  if (S.sheet === 'inspector' && !S.selection) S.sheet = null;
  els.palette.classList.toggle('open', S.sheet === 'palette');
  els.inspector.classList.toggle('open', S.sheet === 'inspector');
  els.drawer.classList.toggle('open', !!S.drawerOpen);
  els.drawer.setAttribute('aria-hidden', S.drawerOpen ? 'false' : 'true');
  els.scrim.hidden = !(S.drawerOpen || S.sheet);
}

// ---------------------------------------------------------------- render ----
export function render(opts = {}) {
  if (!els.topbar) return;
  renderBoot();
  if (!S.ready) return;
  if (opts.dataOnly) {
    if (!isDragging() && S.view === 'design') {
      const sc = $('screenScroll');
      const top = sc?.scrollTop || 0;
      renderStage();
      const sc2 = $('screenScroll');
      if (sc2) sc2.scrollTop = top;
    }
    return;
  }
  if (opts.paletteOnly) { renderPalette(); return; }
  if (opts.sheetsOnly) { applyChromeState(); return; }

  const narrow = window.matchMedia('(max-width: 1099px)').matches;
  // Narrow screens open the inspector from grid.js on tap (not on selection,
  // so a drag never pops a sheet over the phone mid-gesture).
  lastSelection = S.selection;

  if (opts.chrome !== false) {
    renderTopbar();
    if (opts.palette !== false) renderPalette();
  }
  if (opts.stage !== false) renderStage();
  if (opts.inspector !== false) renderInspector();
  if (opts.drawer !== false) renderDrawer();
  applyChromeState();
}

// ---------------------------------------------------------------- events ----
function onTopbarClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || !els.topbar.contains(el)) return;
  const act = el.dataset.act;
  const id = el.dataset.id;
  switch (act) {
    case 'page': setActivePage(Number(id)); break;
    case 'add-page': flowAddPage(); break;
    case 'rename-page': e.stopPropagation(); flowRenamePage(Number(id)); break;
    case 'delete-page': e.stopPropagation(); flowDeletePage(Number(id)); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'yaml': setView(S.view === 'yaml' ? 'design' : 'yaml'); break;
    case 'preview': setPreview(!S.preview); break;
    case 'save': save(); break;
    case 'theme': S.drawerOpen ? closeDrawer() : openDrawer(); break;
    case 'palette': setSheet(S.sheet === 'palette' ? null : 'palette'); break;
    case 'exit-preview': setPreview(false); break;
    default: break;
  }
}

function onTopbarKey(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const tab = e.target.closest('.tab[data-act="page"]');
  if (tab) { e.preventDefault(); setActivePage(Number(tab.dataset.id)); }
}

function onTopbarChange(e) {
  if (e.target.id === 'themeSelect') setActiveTheme(e.target.value);
}

function onPaletteClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'close-sheets') { setSheet(null); return; }
  if (el.dataset.act === 'tpl-append' || el.dataset.act === 'tpl-replace') {
    flowTemplate(el.dataset.id, el.dataset.act === 'tpl-replace' ? 'replace' : 'append');
  }
}

function currentConfigWith(key, value) {
  const w = S.selection ? getWidget(S.selection) : null;
  if (!w) return null;
  const cfg = { ...(w.config || {}) };
  if (value === '' || value === null || value === undefined) delete cfg[key];
  else cfg[key] = value;
  return cfg;
}

function onInspectorFocusIn(e) {
  const t = e.target;
  if (t.matches?.('input[data-insp="title"], input[data-insp="icon"], input[data-insp="color"]')) {
    // arm a fresh undo snapshot for the next edit in this field
    t.dataset.undoArmed = '';
  }
}

function onInspectorInput(e) {
  const t = e.target;
  if (!S.selection) return;
  const w = getWidget(S.selection);
  if (!w) return;
  const stageOnly = { stage: true, chrome: false, inspector: false, drawer: false };
  if (['title', 'icon', 'color'].includes(t.dataset.insp) && t.dataset.undoArmed !== '1') {
    t.dataset.undoArmed = '1';
    pushUndo();
  }
  if (t.dataset.insp === 'title') {
    updateWidget(w.id, { title: t.value.slice(0, 80) }, { undo: false, emitOpts: stageOnly });
  } else if (t.dataset.insp === 'icon') {
    const cfg = currentConfigWith('icon', t.value.trim().slice(0, 8));
    updateWidgetConfig(w.id, cfg, { undo: false, emitOpts: stageOnly });
  } else if (t.dataset.insp === 'color') {
    const v = t.value.trim();
    if (v === '' || HEX_RE.test(v)) {
      const cfg = currentConfigWith('color', v ? v.toUpperCase() : '');
      updateWidgetConfig(w.id, cfg, { undo: false, emitOpts: stageOnly });
    }
  }
}

function onInspectorChange(e) {
  const t = e.target;
  if (!S.selection) return;
  const w = getWidget(S.selection);
  if (!w) return;
  if (t.dataset.insp === 'color') {
    const v = t.value.trim();
    if (!(v === '' || HEX_RE.test(v))) {
      t.value = w.color ? w.color.toUpperCase() : '';
      toast('Colour must be a hex value like #FF4D8F', 'error');
    }
  } else if (t.dataset.insp === 'icon') {
    t.value = t.value.trim().slice(0, 8);
  } else if (t.dataset.insp === 'page') {
    setWidgetPage(w.id, Number(t.value));
  }
}

function onInspectorClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'close-sheets') { setSheet(null); return; }
  const w = S.selection ? getWidget(S.selection) : null;
  switch (act) {
    case 'swatch': {
      if (!w) return;
      const c = el.dataset.color || '';
      const cfg = currentConfigWith('color', c);
      updateWidgetConfig(w.id, cfg);
      break;
    }
    case 'w-dec': if (w) setWidgetSize(w.id, w.w - 1, w.h); break;
    case 'w-inc': if (w) setWidgetSize(w.id, w.w + 1, w.h); break;
    case 'h-dec': if (w) setWidgetSize(w.id, w.w, w.h - 1); break;
    case 'h-inc': if (w) setWidgetSize(w.id, w.w, w.h + 1); break;
    case 'duplicate-widget': if (w) duplicateWidget(w.id); break;
    case 'delete-widget': flowDeleteWidget(); break;
    case 'apply-config': applyAdvancedConfig(w); break;
    case 'delete-page': {
      const page = S.pages.find(p => p.id === S.activePage);
      if (page) flowDeletePage(page.id);
      break;
    }
    default: break;
  }
}

function applyAdvancedConfig(w) {
  if (!w) return;
  const ta = els.inspector.querySelector('textarea[data-insp="config"]');
  const errEl = $('cfgError');
  if (!ta) return;
  let parsed;
  try { parsed = JSON.parse(ta.value); }
  catch (e) { if (errEl) { errEl.hidden = false; errEl.textContent = `Invalid JSON — ${e.message}`; } return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    if (errEl) { errEl.hidden = false; errEl.textContent = 'Config must be a JSON object, e.g. { "color": "#FF4D8F" }'; }
    return;
  }
  if (parsed.color !== undefined && (typeof parsed.color !== 'string' || !HEX_RE.test(parsed.color))) {
    if (errEl) { errEl.hidden = false; errEl.textContent = 'config.color must be a hex colour like #FF4D8F'; }
    return;
  }
  if (parsed.icon !== undefined && (typeof parsed.icon !== 'string' || [...parsed.icon.trim()].length > 8)) {
    if (errEl) { errEl.hidden = false; errEl.textContent = 'config.icon must be a short glyph (max 8 chars)'; }
    return;
  }
  updateWidgetConfig(w.id, parsed);
  toast('Config applied', 'ok', 1800);
}

function onPageFieldChange(e) {
  const t = e.target;
  if (!t.dataset.page) return;
  const page = S.pages.find(p => p.id === S.activePage);
  if (!page) return;
  if (t.dataset.page === 'name') updatePage(page.id, { name: t.value });
  else if (t.dataset.page === 'icon') updatePage(page.id, { icon: t.value });
}

function onDrawerInput(e) {
  const t = e.target;
  if (t.dataset.token) {
    const key = t.dataset.token;
    const val = t.value.toUpperCase();
    const hex = els.drawer.querySelector(`[data-token-hex="${key}"]`);
    if (hex) hex.value = val;
    setThemeToken(key, val, { live: true });
    updateThemePreview();
  } else if (t.dataset.tokenHex) {
    const key = t.dataset.tokenHex;
    const v = t.value.trim();
    if (HEX_RE.test(v)) {
      const c = els.drawer.querySelector(`[data-token="${key}"]`);
      if (c) c.value = v;
      setThemeToken(key, v.toUpperCase(), { live: true });
      updateThemePreview();
    }
  } else if (t.dataset.tokenRange) {
    const key = t.dataset.tokenRange;
    const num = Number(t.value);
    const numEl = els.drawer.querySelector(`[data-token-num="${key}"]`);
    if (numEl) numEl.textContent = String(num);
    const cfg = SLIDER_TOKENS.find(x => x[0] === key);
    if (cfg) t.style.setProperty('--fill', `${((num - cfg[2]) / (cfg[3] - cfg[2])) * 100}%`);
    setThemeToken(key, num, { live: true });
    updateThemePreview();
  }
}

function onDrawerChange(e) {
  const t = e.target;
  if (t.dataset.tokenHex) {
    const key = t.dataset.tokenHex;
    const v = t.value.trim();
    if (!HEX_RE.test(v)) {
      const cur = activeTokens()[key];
      t.value = String(cur).toUpperCase();
      toast('Colour must be a hex value like #FF4D8F', 'error');
    }
  } else if (t.dataset.token) {
    const key = t.dataset.token;
    const hex = els.drawer.querySelector(`[data-token-hex="${key}"]`);
    if (hex) hex.value = t.value.toUpperCase();
    setThemeToken(key, t.value.toUpperCase());
    updateThemePreview();
  }
}

function onDrawerClick(e) {
  const el = e.target.closest('[data-act], [data-token-seg]');
  if (!el) return;
  if (el.dataset.tokenSeg) { setThemeToken('shadow', el.dataset.tokenSeg); return; }
  const act = el.dataset.act;
  const name = $('themeName')?.value || '';
  switch (act) {
    case 'close-drawer': closeDrawer(); break;
    case 'theme-reset': resetThemeDraft(); break;
    case 'theme-saveas': saveThemeAs(name); break;
    case 'theme-update': updateCustomTheme(name); break;
    case 'theme-delete': {
      confirmModal({ title: 'Delete this theme?', text: 'The custom theme is removed from the hub. If it is the active theme, the dashboard falls back to PhoneBox.', confirm: 'Delete theme', danger: true })
        .then(ok => { if (ok) deleteCustomTheme(); });
      break;
    }
    default: break;
  }
}

function onStageClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || !els.stage.contains(el)) return;
  const act = el.dataset.act;
  if (act === 'exit-preview') setPreview(false);
  else if (act === 'yaml-reload') loadYaml();
  else if (act === 'yaml-download') downloadYaml();
  else if (act === 'yaml-load') els.fileInput.click();
  else if (act === 'yaml-apply') flowYamlApply();
}

function onYamlInput(e) {
  if (e.target.id === 'yamlText') setYamlText(e.target.value);
}

function onKeydown(e) {
  const tag = e.target?.tagName;
  const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
  const mod = e.ctrlKey || e.metaKey;
  const key = String(e.key || '').toLowerCase();
  if (mod && key === 's') { e.preventDefault(); save(); return; }
  if (mod && key === 'z') {
    if (editing) return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (mod && key === 'y') { if (editing) return; e.preventDefault(); redo(); return; }
  if (e.key === 'Escape') {
    if (isDragging()) return;
    if (S.drawerOpen) { closeDrawer(); return; }
    if (S.preview) { setPreview(false); return; }
    if (S.sheet) { setSheet(null); return; }
    if (S.view === 'yaml') { setView('design'); return; }
    if (S.selection) { selectWidget(null); return; }
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && !editing && S.selection && S.view === 'design' && !S.preview) {
    e.preventDefault();
    deleteWidget(S.selection);
  }
}

function onYamlKeydown(e) {
  if (e.target.id === 'yamlText' && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    flowYamlApply();
  }
}

function onFilePicked(e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    setYamlText(text);
    const ta = $('yamlText');
    if (ta) ta.value = text;
    S.yaml.error = null;
    emit({ stage: true });
    toast(`Loaded ${f.name}`, 'ok');
  };
  reader.onerror = () => toast('Could not read that file', 'error');
  reader.readAsText(f);
}

function onPaletteInput(e) {
  if (e.target.id === 'palSearch') setPaletteQuery(e.target.value);
}

// ------------------------------------------------------------------- init ---
export function initUi() {
  els = {
    topbar: $('topbar'), palette: $('palette'), stage: $('stage'), inspector: $('inspector'),
    drawer: $('themeDrawer'), scrim: $('scrim'), modalRoot: $('modalRoot'), toasts: $('toasts'), boot: $('boot'),
  };
  // hidden file input for YAML → Load file
  const fi = document.createElement('input');
  fi.type = 'file'; fi.accept = '.yaml,.yml,text/yaml,text/plain'; fi.hidden = true;
  fi.addEventListener('change', onFilePicked);
  document.body.appendChild(fi);
  els.fileInput = fi;

  setOnChange(render);
  bus.addEventListener('toast', onToast);

  els.topbar.addEventListener('click', onTopbarClick);
  els.topbar.addEventListener('change', onTopbarChange);
  els.topbar.addEventListener('keydown', onTopbarKey);
  els.palette.addEventListener('click', onPaletteClick);
  els.palette.addEventListener('input', onPaletteInput);
  els.inspector.addEventListener('click', onInspectorClick);
  els.inspector.addEventListener('input', onInspectorInput);
  els.inspector.addEventListener('change', onInspectorChange);
  els.inspector.addEventListener('focusin', onInspectorFocusIn);
  els.inspector.addEventListener('change', onPageFieldChange);
  els.drawer.addEventListener('click', onDrawerClick);
  els.drawer.addEventListener('input', onDrawerInput);
  els.drawer.addEventListener('change', onDrawerChange);
  els.stage.addEventListener('click', onStageClick);
  els.stage.addEventListener('input', onYamlInput);
  els.stage.addEventListener('keydown', onYamlKeydown);
  els.scrim.addEventListener('click', () => { setSheet(null); if (S.drawerOpen) closeDrawer(); });
  document.addEventListener('keydown', onKeydown);

  attachStage(els.stage);
  attachPalette(els.palette, { getScreen: () => $('screen') });

  window.addEventListener('resize', () => { if (S.view === 'design') fitPhone(); });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => { if (S.view === 'design') fitPhone(); });
    ro.observe(els.stage);
  }

  // live data poll (5s) + clock tick
  setInterval(() => { if (!document.hidden && S.ready) pollData(); }, 5000);
  setInterval(() => {
    if (!S.ready || document.hidden || S.view !== 'design' || isDragging()) return;
    const sc = $('screenScroll');
    const top = sc?.scrollTop || 0;
    renderStage();
    const sc2 = $('screenScroll');
    if (sc2) sc2.scrollTop = top;
  }, 30000);

  render();
}
