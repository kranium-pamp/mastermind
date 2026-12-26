// Studio state, undo/redo, mutations and persistence. No DOM here.
import { api, ApiError } from './api.js';
import { toast } from './bus.js';

export const SIZE_TO_WH = { sm: { w: 1, h: 1 }, md: { w: 2, h: 1 }, wide: { w: 4, h: 2 } };
export const LIMITS = { w: [1, 4], h: [1, 3] };

// Used only when the hub omits a token; GET /themes is the source of truth.
export const FALLBACK_TOKENS = {
  bg: '#0B100E', glowA: '#FF4D8F', glowB: '#3DD6C6', card: '#161C19', cardTint: 6,
  border: '#232B26', text: '#FFFFFF', muted: '#8B938F', accent: '#FF4D8F',
  cpu: '#FF4D8F', ram: '#B79CFF', net: '#3DD6C6', disk: '#A9C7FF',
  blur: 70, radius: 24, glass: 65, shadow: 'soft',
};

export const S = {
  ready: false, error: null,
  session: null,
  types: [], typeMap: new Map(),
  widgets: [], pages: [], activePage: 0,
  themes: { builtins: [], custom: [] },
  activeTheme: 'phonebox', savedTheme: 'phonebox',
  themeDraft: null, themeDraftDirty: false,
  templates: [],
  data: {}, dataTs: 0, polling: false,
  selection: null,
  view: 'design', preview: false,
  yaml: { text: '', loading: false, error: null, ok: null },
  undoStack: [], redoStack: [],
  saving: false, loading: false,
  savedSnapshot: '{"pages":[],"widgets":[]}',
  drawerOpen: false,
  paletteQuery: '',
  sheet: null,
  drag: null,
};

let onChange = () => {};
export function setOnChange(fn) { onChange = fn; }
export function emit(opts) { onChange(opts || {}); }

const clone = v => JSON.parse(JSON.stringify(v));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let newSeq = 0;

// ------------------------------------------------------------------ themes --
export function themeById(id) {
  if (typeof id === 'string' && id.startsWith('custom:')) {
    return S.themes.custom.find(t => t.id === id.slice(7)) || null;
  }
  return S.themes.builtins.find(t => t.id === id) || S.themes.custom.find(t => t.id === id) || null;
}
export function mergeTokens(t) { return { ...FALLBACK_TOKENS, ...(t || {}) }; }
export function activeTokens() { return S.themeDraft || mergeTokens(themeById(S.activeTheme)?.tokens); }
export function isCustomTheme(id) { return typeof id === 'string' && id.startsWith('custom:'); }
export function customId(id) { return isCustomTheme(id) ? id.slice(7) : null; }
export function activeThemeName() {
  const t = themeById(S.activeTheme);
  return t ? t.name : (S.activeTheme || 'phonebox');
}

// ----------------------------------------------------------------- widgets --
export function normalizeWidget(raw) {
  const cfg = (raw.config && typeof raw.config === 'object' && !Array.isArray(raw.config)) ? { ...raw.config } : {};
  if (!cfg.icon && raw.icon) cfg.icon = raw.icon;
  if (!cfg.color && raw.color) cfg.color = raw.color;
  const def = S.typeMap.get(raw.type);
  const wh = (Number.isInteger(raw.w) && Number.isInteger(raw.h))
    ? { w: raw.w, h: raw.h }
    : (SIZE_TO_WH[raw.size || def?.size] || SIZE_TO_WH.md);
  return {
    id: String(raw.id), type: raw.type, title: raw.title || def?.name || raw.type,
    config: cfg, icon: cfg.icon || '', color: cfg.color || '',
    page: Number.isInteger(raw.page) ? raw.page : 0,
    position: Number.isInteger(raw.position) ? raw.position : 0,
    w: clamp(Number(wh.w) || 2, 1, 4), h: clamp(Number(wh.h) || 1, 1, 3),
  };
}
export function syncWidgetMeta(w) {
  w.icon = w.config?.icon || '';
  w.color = w.config?.color || '';
}
export function widgetsOnPage(pageId) {
  return S.widgets.filter(w => w.page === pageId)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}
export function getWidget(id) { return S.widgets.find(w => w.id === id) || null; }
export function normalizePositions() {
  for (const p of S.pages) {
    widgetsOnPage(p.id).forEach((w, i) => { w.position = i; });
  }
}
export function widgetType(w) { return S.typeMap.get(w?.type) || null; }

// ---------------------------------------------------------------- undo/redo --
function snap() {
  return { pages: clone(S.pages), widgets: clone(S.widgets), activePage: S.activePage, selection: S.selection };
}
export function pushUndo() {
  S.undoStack.push(snap());
  if (S.undoStack.length > 60) S.undoStack.shift();
  S.redoStack.length = 0;
}
function applySnap(s) {
  S.pages = s.pages; S.widgets = s.widgets; S.activePage = s.activePage; S.selection = s.selection;
  if (!S.pages.some(p => p.id === S.activePage)) S.activePage = S.pages[0]?.id ?? 0;
  if (S.selection && !getWidget(S.selection)) S.selection = null;
}
export function undo() {
  if (!S.undoStack.length) { toast('Nothing to undo', 'info'); return; }
  S.redoStack.push(snap());
  applySnap(S.undoStack.pop());
  emit();
}
export function redo() {
  if (!S.redoStack.length) { toast('Nothing to redo', 'info'); return; }
  S.undoStack.push(snap());
  applySnap(S.redoStack.pop());
  emit();
}
export function canUndo() { return S.undoStack.length > 0; }
export function canRedo() { return S.redoStack.length > 0; }

// ------------------------------------------------------------------ dirty --
export function serialize() {
  return {
    pages: S.pages.map(p => ({ id: p.id, name: p.name, icon: p.icon || '', position: p.position })),
    widgets: S.widgets.map(w => ({ id: w.id, type: w.type, title: w.title, config: w.config, page: w.page, position: w.position, w: w.w, h: w.h })),
  };
}
export function isDirty() { return JSON.stringify(serialize()) !== S.savedSnapshot; }

// ------------------------------------------------------------------- load --
function applyServer({ widgets, pages, themes, theme, templates, data, session }) {
  if (session !== undefined) S.session = session;
  if (themes) S.themes = { builtins: themes.builtins || [], custom: themes.custom || [] };
  if (templates) S.templates = templates.templates || [];
  if (pages) {
    S.pages = (pages.pages || []).map(p => ({ id: p.id, name: p.name, icon: p.icon || '', position: p.position ?? 0 }))
      .sort((a, b) => a.position - b.position || a.id - b.id);
  }
  if (widgets) {
    if (Array.isArray(widgets.types)) {
      S.types = widgets.types;
      S.typeMap = new Map(widgets.types.map(t => [t.type, t]));
    }
    S.widgets = (widgets.widgets || []).map(normalizeWidget);
  }
  if (data) { S.data = data.data || {}; S.dataTs = data.ts || Date.now(); }
  if (!S.pages.length) S.pages = [{ id: 0, name: 'Home', icon: '⌂', position: 0 }];
  if (!S.pages.some(p => p.id === S.activePage)) S.activePage = S.pages[0].id;
  // resolve active theme (settings.theme may point at a custom:<id>)
  let tid = theme || S.activeTheme || 'phonebox';
  const valid = id => S.themes.builtins.some(t => t.id === id) || S.themes.custom.some(t => 'custom:' + t.id === id);
  if (!valid(tid)) tid = 'phonebox';
  S.activeTheme = tid;
  S.themeDraft = mergeTokens(themeById(tid)?.tokens);
  S.themeDraftDirty = false;
  normalizePositions();
  S.savedSnapshot = JSON.stringify(serialize());
  S.savedTheme = tid;
  S.undoStack = []; S.redoStack = [];
  S.selection = S.widgets.some(w => w.id === S.selection) ? S.selection : null;
  S.yaml = { text: '', loading: false, error: null, ok: null };
}

async function fetchCore() {
  const [session, widgets, pages, themes, templates, settings, data] = await Promise.all([
    api('/studio/session'),
    api('/widgets'),
    api('/pages'),
    api('/themes'),
    api('/templates'),
    api('/settings/theme').catch(() => null),
    api('/widgets/data').catch(() => null),
  ]);
  return { session, widgets, pages, themes, templates, data, theme: settings?.theme || 'phonebox' };
}

export async function loadAll() {
  S.loading = true;
  try {
    const core = await fetchCore();
    applyServer(core);
    S.ready = true; S.error = null;
    emit();
    return true;
  } catch (e) {
    S.error = e;
    emit();
    return false;
  } finally { S.loading = false; }
}

export async function reloadState({ selectId, keepView = true } = {}) {
  const prevView = keepView ? S.view : 'design';
  const prevSel = selectId !== undefined ? selectId : S.selection;
  const core = await fetchCore();
  S.activePage = S.activePage;
  applyServer(core);
  S.selection = S.widgets.some(w => w.id === prevSel) ? prevSel : null;
  S.view = prevView;
  emit();
}

export async function pollData() {
  if (S.polling || !S.ready) return;
  S.polling = true;
  try {
    const res = await api('/widgets/data');
    S.data = res.data || {};
    S.dataTs = res.ts || Date.now();
    emit({ dataOnly: true });
  } catch { /* keep the last sample; the next tick retries */ }
  finally { S.polling = false; }
}

// -------------------------------------------------------------- widget ops --
export function selectWidget(id) {
  if (S.selection === id) return;
  S.selection = id;
  emit({ stage: true, chrome: true, inspector: true, drawer: false });
}

export function addWidget(type, { page = S.activePage, index = null } = {}) {
  const def = S.typeMap.get(type);
  if (!def) { toast(`Unknown widget type: ${type}`, 'error'); return null; }
  const wh = SIZE_TO_WH[def.size] || SIZE_TO_WH.md;
  const list = widgetsOnPage(page);
  const pos = index === null || index === undefined ? list.length : clamp(index, 0, list.length);
  pushUndo();
  const w = {
    id: `new-${(++newSeq).toString(36)}-${Date.now().toString(36)}`,
    type, title: def.name, config: { ...(def.default_config || {}) }, icon: '', color: '',
    page, position: pos, w: wh.w, h: wh.h, _new: true,
  };
  syncWidgetMeta(w);
  for (const x of list) if (x.position >= pos) x.position += 1;
  S.widgets.push(w);
  normalizePositions();
  S.selection = w.id;
  emit();
  return w;
}

export function deleteWidget(id) {
  const w = getWidget(id);
  if (!w) return;
  pushUndo();
  S.widgets = S.widgets.filter(x => x.id !== id);
  if (S.selection === id) S.selection = null;
  normalizePositions();
  emit();
}

export function updateWidget(id, patch, { undo = true, emitOpts } = {}) {
  const w = getWidget(id);
  if (!w) return;
  if (undo) pushUndo();
  Object.assign(w, patch);
  if (patch.config) { w.config = patch.config; syncWidgetMeta(w); }
  normalizePositions();
  emit(emitOpts);
}

export function updateWidgetConfig(id, cfg, opts) {
  updateWidget(id, { config: cfg }, opts);
}

export function setWidgetSize(id, width, height, { undo = true, emitOpts } = {}) {
  const wd = getWidget(id);
  if (!wd) return;
  const nw = clamp(Math.round(width), LIMITS.w[0], LIMITS.w[1]);
  const nh = clamp(Math.round(height), LIMITS.h[0], LIMITS.h[1]);
  if (wd.w === nw && wd.h === nh) return;
  if (undo) pushUndo();
  wd.w = nw; wd.h = nh;
  emit(emitOpts);
}

export function moveWidget(id, pageId, index) {
  const wd = getWidget(id);
  if (!wd) return;
  const from = wd.page;
  const target = S.pages.some(p => p.id === pageId) ? pageId : from;
  const list = widgetsOnPage(target).filter(x => x.id !== id);
  const at = clamp(index, 0, list.length);
  if (from === target && list.length === widgetsOnPage(target).length - 1) {
    const cur = widgetsOnPage(target).findIndex(x => x.id === id);
    if (cur === at) return;
  }
  pushUndo();
  wd.page = target;
  list.splice(at, 0, wd);
  list.forEach((x, i) => { x.position = i; });
  S.selection = id;
  emit();
}

export function setWidgetPage(id, pageId) {
  moveWidget(id, pageId, 9999);
}

export function duplicateWidget(id) {
  const src = getWidget(id);
  if (!src) return null;
  pushUndo();
  const list = widgetsOnPage(src.page);
  const idx = list.findIndex(x => x.id === id);
  const copy = clone(src);
  copy.id = `new-${(++newSeq).toString(36)}-${Date.now().toString(36)}`;
  copy._new = true;
  copy.title = `${src.title} copy`.slice(0, 80);
  for (const x of list) if (x.position > idx) x.position += 1;
  copy.position = idx + 1;
  S.widgets.push(copy);
  normalizePositions();
  S.selection = copy.id;
  emit();
  return copy;
}

// ------------------------------------------------------------------ pages --
export function setActivePage(id) {
  if (!S.pages.some(p => p.id === id)) return;
  S.activePage = id; S.selection = null;
  emit();
}

export function addPage(name, icon = '') {
  const clean = String(name || '').trim();
  if (!clean) { toast('Page name is required', 'error'); return null; }
  if (clean.length > 40) { toast('Page name must be 40 characters or fewer', 'error'); return null; }
  pushUndo();
  const id = Math.max(-1, ...S.pages.map(p => p.id)) + 1;
  const p = { id, name: clean, icon: String(icon || '').trim().slice(0, 8), position: S.pages.length };
  S.pages.push(p);
  S.activePage = id; S.selection = null;
  emit();
  return p;
}

export function updatePage(id, { name, icon }) {
  const p = S.pages.find(x => x.id === id);
  if (!p) return;
  const clean = String(name ?? p.name).trim();
  if (!clean) { toast('Page name is required', 'error'); return; }
  if (clean.length > 40) { toast('Page name must be 40 characters or fewer', 'error'); return; }
  pushUndo();
  p.name = clean;
  if (icon !== undefined) p.icon = String(icon).trim().slice(0, 8);
  emit();
}

export function deletePage(id) {
  if (S.pages.length <= 1) { toast('The last page cannot be deleted', 'error'); return; }
  const p = S.pages.find(x => x.id === id);
  if (!p) return;
  pushUndo();
  const remaining = S.pages.filter(x => x.id !== id).sort((a, b) => a.position - b.position || a.id - b.id);
  const target = remaining[0].id;
  const moved = widgetsOnPage(id);
  const targetList = widgetsOnPage(target);
  let pos = targetList.length;
  for (const w of moved) { w.page = target; w.position = pos++; }
  S.pages = remaining;
  S.pages.forEach((x, i) => { x.position = i; });
  if (S.activePage === id) S.activePage = target;
  normalizePositions();
  emit();
}

// ----------------------------------------------------------------- themes --
export async function setActiveTheme(id) {
  const t = themeById(id);
  if (!t) { toast(`Unknown theme: ${id}`, 'error'); return; }
  const prev = { active: S.activeTheme, draft: clone(S.themeDraft), dirty: S.themeDraftDirty };
  if (S.themeDraftDirty && S.activeTheme !== id) toast('Unsaved theme edits discarded', 'info');
  S.activeTheme = id;
  S.themeDraft = mergeTokens(t.tokens);
  S.themeDraftDirty = false;
  emit();
  try {
    await api('/settings/theme', { method: 'PUT', body: { theme: id } });
    S.savedTheme = id;
    toast(`Theme: ${t.name}`, 'ok');
  } catch (e) {
    S.activeTheme = prev.active; S.themeDraft = prev.draft; S.themeDraftDirty = prev.dirty;
    emit();
    toast(`Could not switch theme — ${e.message}`, 'error');
  }
}

export function setThemeToken(key, value, { live = false } = {}) {
  if (!S.themeDraft) S.themeDraft = mergeTokens(themeById(S.activeTheme)?.tokens);
  S.themeDraft[key] = value;
  S.themeDraftDirty = true;
  emit(live ? { stage: true, chrome: false, inspector: false, drawer: false } : { stage: true, chrome: true, inspector: false, drawer: true });
}

export function resetThemeDraft() {
  S.themeDraft = mergeTokens(themeById(S.activeTheme)?.tokens);
  S.themeDraftDirty = false;
  emit();
}

export async function saveThemeAs(name) {
  const clean = String(name || '').trim();
  if (!clean) { toast('Give the theme a name first', 'error'); return null; }
  if (clean.length > 40) { toast('Theme name must be 40 characters or fewer', 'error'); return null; }
  try {
    const created = await api('/themes', { method: 'POST', body: { name: clean, tokens: S.themeDraft } });
    const id = created?.id || created?.theme?.id;
    if (!id) throw new Error('hub did not return the new theme id');
    const fullId = 'custom:' + id;
    await api('/settings/theme', { method: 'PUT', body: { theme: fullId } });
    const themes = await api('/themes');
    S.themes = { builtins: themes.builtins || [], custom: themes.custom || [] };
    S.activeTheme = fullId;
    S.themeDraft = mergeTokens(themeById(fullId)?.tokens || S.themeDraft);
    S.themeDraftDirty = false;
    S.savedTheme = fullId;
    emit();
    toast(`Theme “${clean}” saved and applied`, 'ok');
    return fullId;
  } catch (e) {
    toast(`Could not save theme — ${e.message}`, 'error');
    return null;
  }
}

export async function updateCustomTheme(name) {
  const id = customId(S.activeTheme);
  if (!id) return null;
  const body = { tokens: S.themeDraft };
  if (name && String(name).trim()) body.name = String(name).trim().slice(0, 40);
  try {
    await api(`/themes/${encodeURIComponent(id)}`, { method: 'PATCH', body });
    const themes = await api('/themes');
    S.themes = { builtins: themes.builtins || [], custom: themes.custom || [] };
    S.themeDraft = mergeTokens(themeById(S.activeTheme)?.tokens || S.themeDraft);
    S.themeDraftDirty = false;
    emit();
    toast('Theme updated', 'ok');
    return true;
  } catch (e) {
    toast(`Could not update theme — ${e.message}`, 'error');
    return null;
  }
}

export async function deleteCustomTheme() {
  const id = customId(S.activeTheme);
  if (!id) return null;
  try {
    const res = await api(`/themes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const themes = await api('/themes');
    S.themes = { builtins: themes.builtins || [], custom: themes.custom || [] };
    const fallback = res?.theme || 'phonebox';
    S.activeTheme = fallback;
    S.themeDraft = mergeTokens(themeById(fallback)?.tokens);
    S.themeDraftDirty = false;
    S.savedTheme = fallback;
    emit();
    toast('Theme deleted', 'ok');
    return true;
  } catch (e) {
    toast(`Could not delete theme — ${e.message}`, 'error');
    return null;
  }
}

// -------------------------------------------------------------------- save --
export async function save() {
  if (S.saving || !S.ready) return false;
  if (!isDirty() && S.activeTheme === S.savedTheme) { toast('Everything is already saved', 'info'); return true; }
  S.saving = true;
  emit({ stage: false, chrome: true, inspector: false, drawer: false });
  const baseline = JSON.parse(S.savedSnapshot || '{"pages":[],"widgets":[]}');
  const baseById = new Map((baseline.widgets || []).map(w => [w.id, w]));
  let mutated = false;
  let selectionBefore = S.selection;
  try {
    const pagesPayload = S.pages.map((p, i) => ({ id: p.id, name: p.name, icon: p.icon || '', position: i }));
    const existing = S.widgets.filter(w => !w._new);
    const layoutBody = ws => ({ pages: pagesPayload, widgets: ws.map(w => ({ id: w.id, page: w.page, position: w.position, w: w.w, h: w.h, config: w.config })) });

    // 1. pages + layout for existing widgets (creates new pages first so POST /widgets can target them)
    if (pagesPayload.length) {
      await api('/widgets/layout', { method: 'POST', body: layoutBody(existing) });
      mutated = true;
    }
    // 2. create widgets that only exist locally
    const idMap = new Map();
    for (const w of S.widgets.filter(x => x._new)) {
      const res = await api('/widgets', { method: 'POST', body: { type: w.type, title: w.title, page: w.page, w: w.w, h: w.h, config: w.config } });
      const nw = res?.widget || res;
      if (!nw?.id) throw new Error('hub did not return the new widget id');
      idMap.set(w.id, String(nw.id));
      w.id = String(nw.id);
      delete w._new;
      mutated = true;
    }
    // 3. final layout so new widgets get their position/size/config
    if (idMap.size) await api('/widgets/layout', { method: 'POST', body: layoutBody(S.widgets) });
    // 4. title changes need PATCH (layout does not carry title)
    for (const w of S.widgets) {
      const b = baseById.get(w.id);
      if (b && b.title !== w.title) await api(`/widgets/${encodeURIComponent(w.id)}`, { method: 'PATCH', body: { title: w.title } });
    }
    // 5. delete removed widgets
    for (const b of baseline.widgets || []) {
      if (!S.widgets.some(w => w.id === b.id)) {
        await api(`/widgets/${encodeURIComponent(b.id)}`, { method: 'DELETE' });
        mutated = true;
      }
    }
    // 6. delete removed pages (widgets were already moved by the layout call)
    for (const p of baseline.pages || []) {
      if (!S.pages.some(x => x.id === p.id)) {
        await api(`/pages/${p.id}`, { method: 'DELETE' });
        mutated = true;
      }
    }
    // 7. theme (theme selects normally apply immediately; this is a safety net)
    if (S.activeTheme !== S.savedTheme) {
      await api('/settings/theme', { method: 'PUT', body: { theme: S.activeTheme } });
      S.savedTheme = S.activeTheme;
    }
    await reloadState({ selectId: idMap.get(selectionBefore) || selectionBefore });
    toast('Saved — the phone picks it up live', 'ok');
    return true;
  } catch (e) {
    toast(`Save failed — ${e.message}`, 'error');
    if (mutated) {
      try { await reloadState({ selectId: null }); toast('Reloaded the hub state after the partial save', 'info'); }
      catch { /* keep local state; the next save will retry */ }
    }
    return false;
  } finally {
    S.saving = false;
    emit({ stage: false, chrome: true, inspector: false, drawer: false });
  }
}

// --------------------------------------------------------------- templates --
export async function applyTemplate(id, mode) {
  try {
    await api(`/templates/${encodeURIComponent(id)}/apply`, { method: 'POST', body: { mode } });
    await reloadState({ selectId: null });
    toast(`Template applied (${mode})`, 'ok');
    return true;
  } catch (e) {
    toast(`Could not apply template — ${e.message}`, 'error');
    return false;
  }
}

// ------------------------------------------------------------------- yaml --
export async function loadYaml() {
  S.yaml = { text: '', loading: true, error: null, ok: null };
  emit({ stage: true, chrome: false, inspector: false, drawer: false });
  try {
    const text = await api('/dashboard.yaml');
    S.yaml = { text: typeof text === 'string' ? text : '', loading: false, error: null, ok: null };
    emit({ stage: true, chrome: false, inspector: false, drawer: false });
  } catch (e) {
    S.yaml = { text: '', loading: false, error: { message: e.message }, ok: null };
    emit({ stage: true, chrome: false, inspector: false, drawer: false });
  }
}

export function setYamlText(text) {
  S.yaml.text = text;
  if (S.yaml.error) S.yaml.error = null;
}

export function validateYamlLocally(text) {
  const y = globalThis.jsyaml;
  if (!y || typeof y.load !== 'function') return null;
  try {
    const doc = y.load(text);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { message: 'The document must be a YAML mapping' };
    return null;
  } catch (e) {
    const msg = String(e?.message || e).split('\n')[0];
    return { message: msg };
  }
}

export async function applyYaml(text) {
  const local = validateYamlLocally(text);
  if (local) { S.yaml.error = local; emit({ stage: true }); return false; }
  S.yaml.error = null; S.yaml.ok = null;
  emit({ stage: true });
  try {
    const res = await api('/dashboard.yaml', { method: 'PUT', body: text, contentType: 'text/yaml; charset=utf-8' });
    await reloadState({ keepView: false });
    S.view = 'design';
    toast('YAML applied — dashboard replaced', 'ok');
    return res;
  } catch (e) {
    const info = e.info || {};
    S.yaml.error = { message: info.error || e.message, path: info.path || null };
    emit({ stage: true });
    return false;
  }
}

// ---------------------------------------------------------------- ui flags --
export function setView(view) {
  if (S.view === view) return;
  S.view = view;
  emit();
  if (view === 'yaml') loadYaml();
}
export function setPreview(on) {
  S.preview = !!on;
  if (on && S.view !== 'design') { S.view = 'design'; }
  emit();
}
export function openDrawer() { S.drawerOpen = true; emit({ drawer: true, stage: false, chrome: true, inspector: false }); }
export function closeDrawer() { S.drawerOpen = false; emit({ drawer: true, stage: false, chrome: true, inspector: false }); }
export function setSheet(sheet) { S.sheet = sheet || null; emit({ stage: false, chrome: false, inspector: false, drawer: false, sheetsOnly: true }); }
export function setPaletteQuery(q) { S.paletteQuery = q; emit({ stage: false, chrome: false, inspector: false, drawer: false, paletteOnly: true }); }

export function errorMessage(e) {
  if (!(e instanceof ApiError)) return String(e?.message || e);
  if (e.status === 403 || e.status === 401) return 'Studio session expired or invalid — reopen Studio from the app.';
  if (e.status === 0) return 'Hub unreachable — check your connection.';
  return e.message;
}
