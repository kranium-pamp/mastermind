#!/usr/bin/env node
// Task 3.12 (v0.25.0) — live test for the dashboard config model:
//   * w/h widget sizing (POST/PATCH/layout, derived `size`, bad_size 400)
//   * custom themes CRUD + token validation + custom:<id> active + delete resets
//   * GET/PUT /dashboard.yaml (round-trip, themes map, full-document delete,
//     invalid YAML/validation → 400 with NO changes)
//   * studio plumbing: POST /studio/session (mTLS), x-studio-token auth path,
//     bad token 403, GET /studio/session identity, static + vendor js-yaml.
//
// Self-cleaning: snapshots the live dashboard as the YAML document (and the
// custom theme list) at start and restores it at the end with a PUT of that
// exact document, then verifies pages/widgets/theme/custom themes match.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.HUB_HTTP || 'http://127.0.0.1:7020';
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const SECRET = (/^MIND_PROXY_SECRET=(.*)$/m.exec(env) || [])[1]?.trim();
if (!SECRET) { console.log(JSON.stringify({ ok: false, error: 'MIND_PROXY_SECRET missing from .env' })); process.exit(1); }

const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, ...(detail ? { detail } : {}) });
  if (!cond) failed++;
  console.log(JSON.stringify({ check: name, ok: !!cond, ...(detail ? { detail } : {}) }));
}

async function rest(device, method, path, body, { noAuth = false, raw = false, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  if (!noAuth) {
    headers['x-mind-proxy'] = SECRET;
    headers['x-client-cn'] = `CN=${device}`;
  }
  const res = await fetch(BASE + path, {
    method, headers,
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, contentType: res.headers.get('content-type') || '' };
}

const VALID_TOKENS = {
  bg: '#101418', glowA: '#FF4D8F', glowB: '#22D3EE', card: '#1A2126',
  cardTint: 8, border: '#2A343B', text: '#FFFFFF', muted: '#93A0A8',
  accent: '#FF7AB0', cpu: '#FF7AB0', ram: '#B79CFF', net: '#3DD6C6',
  disk: '#A9C7FF', blur: 48, radius: 18, glass: 55, shadow: 'soft',
};

const yamlPut = (device, text) => rest(device, 'PUT', '/dashboard.yaml', text,
  { raw: true, headers: { 'content-type': 'text/yaml' } });

async function snapshot() {
  const [y, th] = await Promise.all([
    rest('rig', 'GET', '/dashboard.yaml'),
    rest('rig', 'GET', '/themes'),
  ]);
  const pages = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  const widgets = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  return {
    yaml: y.text,
    theme: (await rest('rig', 'GET', '/settings/theme')).json?.theme,
    pages, widgets,
    themes: th.json?.custom || [],
  };
}

async function restore(snap) {
  // 1) remove every custom theme, re-create the snapshot ones.
  const cur = (await rest('rig', 'GET', '/themes')).json?.custom || [];
  for (const t of cur) await rest('rig', 'DELETE', `/themes/${t.id}`);
  for (const t of snap.themes) {
    await rest('rig', 'POST', '/themes', { name: t.name, tokens: t.tokens });
  }
  // 2) PUT the snapshotted YAML document back (full document = exact state).
  const r = await yamlPut('rig', snap.yaml);
  // 3) The YAML document only carries order-within-page, so restore the
  // snapshot's exact positions (and w/h/config) via the layout endpoint.
  const layout = snap.widgets.map(w => ({
    id: w.id, page: w.page, position: w.position, w: w.w, h: w.h, config: w.config,
  }));
  if (layout.length) await rest('rig', 'POST', '/widgets/layout', { pages: [], widgets: layout });
  if (r.status !== 200) {
    for (const w of snap.widgets) {
      await rest('rig', 'PATCH', `/widgets/${w.id}`, {
        title: w.title, w: w.w, h: w.h, page: w.page, config: w.config,
        enabled: w.enabled,
      });
    }
    await rest('rig', 'PUT', '/settings/theme', { theme: snap.theme });
  }
}

const normWidget = w => ({
  id: w.id, type: w.type, title: w.title, w: w.w, h: w.h, size: w.size,
  page: w.page, position: w.position, enabled: w.enabled, config: w.config || {},
});
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const snap = await snapshot();
  check('snapshot: live dashboard loaded', snap.pages.length >= 1 && snap.widgets.length >= 1,
    { pages: snap.pages.length, widgets: snap.widgets.length, theme: snap.theme });
  check('snapshot: no leftover custom themes before test', snap.themes.length === 0,
    { custom: snap.themes.map(t => t.id) });

  // ======================= 1) themes =====================================
  const themesHuawei = await rest('huawei', 'GET', '/themes');
  check('GET /themes any-device 200', themesHuawei.status === 200 &&
    Array.isArray(themesHuawei.json?.builtins) && Array.isArray(themesHuawei.json?.custom),
    { status: themesHuawei.status });
  const themesNoAuth = await rest('rig', 'GET', '/themes', undefined, { noAuth: true });
  check('GET /themes unauth 403', themesNoAuth.status === 403, { status: themesNoAuth.status });

  const builtins = themesHuawei.json?.builtins || [];
  const keys = ['bg', 'glowA', 'glowB', 'card', 'cardTint', 'border', 'text', 'muted',
    'accent', 'cpu', 'ram', 'net', 'disk', 'blur', 'radius', 'glass', 'shadow'];
  check('builtins: 4 token palettes', builtins.length === 4 &&
    ['phonebox', 'amoled', 'neumorphism', 'depth'].every(id => builtins.some(b => b.id === id)),
    { ids: builtins.map(b => b.id) });
  check('builtins: every palette carries all tokens', builtins.every(b =>
    keys.every(k => b.tokens?.[k] !== undefined) && typeof b.name === 'string'),
    { missing: builtins.flatMap(b => keys.filter(k => b.tokens?.[k] === undefined)) });
  check('builtins: neumorphism is soft/neumorph token set',
    builtins.find(b => b.id === 'neumorphism')?.tokens?.shadow === 'neumorph' &&
    builtins.find(b => b.id === 'phonebox')?.tokens?.shadow === 'soft');

  const postHuawei = await rest('huawei', 'POST', '/themes', { name: 'x', tokens: VALID_TOKENS });
  check('POST /themes non-enroller 403', postHuawei.status === 403, { status: postHuawei.status });
  const postNoAuth = await rest('rig', 'POST', '/themes', { name: 'x', tokens: VALID_TOKENS }, { noAuth: true });
  check('POST /themes unauth 403', postNoAuth.status === 403, { status: postNoAuth.status });

  const badName = await rest('rig', 'POST', '/themes', { name: '   ', tokens: VALID_TOKENS });
  check('POST /themes empty name 400', badName.status === 400, { status: badName.status });
  const badHex = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, bg: 'red' } });
  check('POST /themes bad hex token 400', badHex.status === 400, { status: badHex.status, error: badHex.json?.error });
  const missingTok = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, blur: undefined } });
  check('POST /themes missing token 400', missingTok.status === 400, { status: missingTok.status });
  const badBlur = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, blur: 81 } });
  check('POST /themes blur out of range 400', badBlur.status === 400, { status: badBlur.status });
  const badRadius = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, radius: 2 } });
  check('POST /themes radius out of range 400', badRadius.status === 400, { status: badRadius.status });
  const badShadow = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, shadow: 'hard' } });
  check('POST /themes bad shadow 400', badShadow.status === 400, { status: badShadow.status });
  const badTint = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, cardTint: 101 } });
  check('POST /themes cardTint out of range 400', badTint.status === 400, { status: badTint.status });
  const badGlass = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, glass: -1 } });
  check('POST /themes glass out of range 400', badGlass.status === 400, { status: badGlass.status });
  const extraTok = await rest('rig', 'POST', '/themes', { name: 'Bad', tokens: { ...VALID_TOKENS, nope: 1 } });
  check('POST /themes unknown token 400', extraTok.status === 400, { status: extraTok.status });

  const created = await rest('rig', 'POST', '/themes', { name: 'CM Test Theme', tokens: VALID_TOKENS });
  const tid = created.json?.id;
  check('POST /themes 201 {id,name,tokens}', created.status === 201 && tid === 'cm-test-theme' &&
    created.json?.name === 'CM Test Theme' && created.json?.tokens?.accent === '#FF7AB0',
    { status: created.status, id: tid });
  const dup = await rest('rig', 'POST', '/themes', { name: 'CM Test Theme', tokens: VALID_TOKENS });
  check('POST /themes duplicate name → dedup suffix', dup.status === 201 && dup.json?.id === 'cm-test-theme-2',
    { id: dup.json?.id });
  const listAfter = await rest('rig', 'GET', '/themes');
  check('GET /themes lists custom rows', listAfter.json?.custom?.length === 2 &&
    listAfter.json.custom.some(t => t.id === tid), { custom: listAfter.json?.custom?.map(t => t.id) });

  const patchHuawei = await rest('huawei', 'PATCH', `/themes/${tid}`, { name: 'nope' });
  check('PATCH /themes/:id non-enroller 403', patchHuawei.status === 403, { status: patchHuawei.status });
  const patchBad = await rest('rig', 'PATCH', `/themes/${tid}`, { tokens: { ...VALID_TOKENS, accent: '#zzzzzz' } });
  check('PATCH /themes/:id bad token 400', patchBad.status === 400, { status: patchBad.status });
  const patchOk = await rest('rig', 'PATCH', `/themes/${tid}`, {
    name: 'CM Test Theme v2', tokens: { ...VALID_TOKENS, accent: '#00FFAA', blur: 12 },
  });
  check('PATCH /themes/:id updates name+tokens', patchOk.status === 200 &&
    patchOk.json?.name === 'CM Test Theme v2' && patchOk.json?.tokens?.accent === '#00FFAA' &&
    patchOk.json?.tokens?.blur === 12, { status: patchOk.status });
  const patch404 = await rest('rig', 'PATCH', '/themes/no-such-theme', { name: 'x' });
  check('PATCH unknown theme 404', patch404.status === 404, { status: patch404.status });

  const setHuawei = await rest('huawei', 'PUT', '/settings/theme', { theme: `custom:${tid}` });
  check('PUT /settings/theme custom non-enroller 403', setHuawei.status === 403, { status: setHuawei.status });
  const setUnknown = await rest('rig', 'PUT', '/settings/theme', { theme: 'custom:nope' });
  check('PUT /settings/theme unknown custom 404', setUnknown.status === 404 &&
    setUnknown.json?.error === 'unknown_theme', { status: setUnknown.status, error: setUnknown.json?.error });
  const setBadBuiltin = await rest('rig', 'PUT', '/settings/theme', { theme: 'sparkles' });
  check('PUT /settings/theme unknown builtin 400', setBadBuiltin.status === 400, { status: setBadBuiltin.status });
  const setOk = await rest('rig', 'PUT', '/settings/theme', { theme: `custom:${tid}` });
  const themeNow = await rest('rig', 'GET', '/settings/theme');
  check('PUT /settings/theme custom:<id> 200 + persisted', setOk.status === 200 &&
    themeNow.json?.theme === `custom:${tid}`, { status: setOk.status, theme: themeNow.json?.theme });

  // Delete the active custom theme → settings reset to phonebox.
  const delHuawei = await rest('huawei', 'DELETE', `/themes/${dup.json?.id}`);
  check('DELETE /themes/:id non-enroller 403', delHuawei.status === 403, { status: delHuawei.status });
  const delActive = await rest('rig', 'DELETE', `/themes/${tid}`);
  const afterDel = await rest('rig', 'GET', '/settings/theme');
  check('DELETE active custom theme resets theme to phonebox', delActive.status === 200 &&
    delActive.json?.reset === true && afterDel.json?.theme === 'phonebox',
    { status: delActive.status, theme: afterDel.json?.theme });
  const del404 = await rest('rig', 'DELETE', `/themes/${tid}`);
  check('DELETE unknown theme 404', del404.status === 404, { status: del404.status });
  // Remove the dedup leftover too.
  await rest('rig', 'DELETE', `/themes/${dup.json?.id}`);

  // ======================= 2) w/h sizing =================================
  const listW = await rest('rig', 'GET', '/widgets');
  const w0 = listW.json?.widgets?.[0];
  check('GET /widgets rows include w,h,size', !!w0 && Number.isInteger(w0.w) &&
    Number.isInteger(w0.h) && typeof w0.size === 'string',
    { sample: w0 && { id: w0.id, w: w0.w, h: w0.h, size: w0.size } });
  check('legacy sizes map: wide→4x2, md→2x1, sm→1x1', listW.json.widgets.every(w =>
    (w.size === 'wide' ? w.w === 4 : true) &&
    (w.size === 'md' ? w.w === 2 && w.h === 1 : true) &&
    (w.size === 'sm' ? w.w === 1 && w.h === 1 : true)),
    { bad: listW.json.widgets.filter(w =>
      (w.size === 'wide' && w.w !== 4) ||
      (w.size === 'md' && !(w.w === 2 && w.h === 1)) ||
      (w.size === 'sm' && !(w.w === 1 && w.h === 1))).map(w => w.id) });

  const newHuawei = await rest('huawei', 'POST', '/widgets', { type: 'clock', w: 1, h: 1 });
  check('POST /widgets non-enroller 403', newHuawei.status === 403, { status: newHuawei.status });
  for (const [label, body] of [
    ['w=0', { type: 'clock', w: 0, h: 1 }],
    ['w=5', { type: 'clock', w: 5, h: 1 }],
    ['w=1.5', { type: 'clock', w: 1.5, h: 1 }],
    ['h=0', { type: 'clock', w: 1, h: 0 }],
    ['h=4', { type: 'clock', w: 1, h: 4 }],
    ['h=1.5', { type: 'clock', w: 1, h: 1.5 }],
    ['size=huge', { type: 'clock', size: 'huge' }],
  ]) {
    const r = await rest('rig', 'POST', '/widgets', body);
    check(`POST /widgets bad_size 400 (${label})`, r.status === 400 && r.json?.error === 'bad_size',
      { status: r.status, error: r.json?.error });
  }
  const postWH = await rest('rig', 'POST', '/widgets', {
    type: 'clock', title: 'CM WH Clock', w: 3, h: 2, page: 0,
  });
  const wid = postWH.json?.widget?.id;
  check('POST /widgets w/h → 201 with w,h and size=custom', postWH.status === 201 &&
    postWH.json?.widget?.w === 3 && postWH.json?.widget?.h === 2 &&
    postWH.json?.widget?.size === 'custom',
    { status: postWH.status, widget: postWH.json?.widget && normWidget(postWH.json.widget) });
  const postSm = await rest('rig', 'POST', '/widgets', { type: 'clock', title: 'CM Sm Clock', w: 1, h: 1 });
  check('POST /widgets 1x1 → size sm', postSm.status === 201 && postSm.json?.widget?.size === 'sm');
  const postMd = await rest('rig', 'POST', '/widgets', { type: 'clock', title: 'CM Md Clock', w: 2, h: 1 });
  check('POST /widgets 2x1 → size md', postMd.status === 201 && postMd.json?.widget?.size === 'md');
  const postWide = await rest('rig', 'POST', '/widgets', { type: 'clock', title: 'CM Wide Clock', w: 4, h: 3 });
  check('POST /widgets 4x3 → size wide', postWide.status === 201 && postWide.json?.widget?.size === 'wide');
  const postLegacy = await rest('rig', 'POST', '/widgets', { type: 'clock', title: 'CM Legacy Clock', size: 'sm' });
  check('POST /widgets legacy size still accepted (sm→1x1)', postLegacy.status === 201 &&
    postLegacy.json?.widget?.w === 1 && postLegacy.json?.widget?.h === 1 &&
    postLegacy.json?.widget?.size === 'sm');

  const patchWH = await rest('rig', 'PATCH', `/widgets/${wid}`, { w: 2, h: 3 });
  check('PATCH /widgets/:id w/h updates + derived size', patchWH.status === 200 &&
    patchWH.json?.widget?.w === 2 && patchWH.json?.widget?.h === 3 &&
    patchWH.json?.widget?.size === 'custom', { widget: patchWH.json?.widget && normWidget(patchWH.json.widget) });
  const patchBadW = await rest('rig', 'PATCH', `/widgets/${wid}`, { w: 9 });
  check('PATCH /widgets/:id bad w 400 bad_size', patchBadW.status === 400 && patchBadW.json?.error === 'bad_size',
    { status: patchBadW.status, error: patchBadW.json?.error });
  const patchBadH = await rest('rig', 'PATCH', `/widgets/${wid}`, { h: 4 });
  check('PATCH /widgets/:id bad h 400 bad_size', patchBadH.status === 400 && patchBadH.json?.error === 'bad_size',
    { status: patchBadH.status, error: patchBadH.json?.error });
  const patchOne = await rest('rig', 'PATCH', `/widgets/${wid}`, { w: 4 });
  check('PATCH /widgets/:id w alone keeps h', patchOne.status === 200 &&
    patchOne.json?.widget?.w === 4 && patchOne.json?.widget?.h === 3,
    { w: patchOne.json?.widget?.w, h: patchOne.json?.widget?.h });
  const patchLegacy = await rest('rig', 'PATCH', `/widgets/${wid}`, { size: 'md' });
  check('PATCH /widgets/:id legacy size → 2x1 md', patchLegacy.status === 200 &&
    patchLegacy.json?.widget?.w === 2 && patchLegacy.json?.widget?.h === 1 &&
    patchLegacy.json?.widget?.size === 'md');

  const layoutOk = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: wid, page: 0, position: 0, w: 3, h: 3 }],
  });
  const afterLayout = (await rest('rig', 'GET', '/widgets')).json?.widgets?.find(w => w.id === wid);
  check('POST /widgets/layout w/h persists', layoutOk.status === 200 &&
    afterLayout?.w === 3 && afterLayout?.h === 3 && afterLayout?.size === 'custom',
    { status: layoutOk.status, widget: afterLayout && normWidget(afterLayout) });
  const layoutBad = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: wid, page: 0, position: 0, w: 5, h: 1 }],
  });
  check('POST /widgets/layout bad w 400 bad_size', layoutBad.status === 400 && layoutBad.json?.error === 'bad_size',
    { status: layoutBad.status, error: layoutBad.json?.error });
  const layoutBadH = await rest('rig', 'POST', '/widgets/layout', {
    pages: [], widgets: [{ id: wid, page: 0, position: 0, h: 0 }],
  });
  check('POST /widgets/layout bad h 400 bad_size', layoutBadH.status === 400 && layoutBadH.json?.error === 'bad_size');

  // ======================= 3) dashboard.yaml ==============================
  const yHuawei = await rest('huawei', 'GET', '/dashboard.yaml');
  check('GET /dashboard.yaml any-device text/yaml', yHuawei.status === 200 &&
    yHuawei.contentType.includes('text/yaml') && typeof yHuawei.text === 'string',
    { status: yHuawei.status, ct: yHuawei.contentType });
  const yNoAuth = await rest('rig', 'GET', '/dashboard.yaml', undefined, { noAuth: true });
  check('GET /dashboard.yaml unauth 403', yNoAuth.status === 403, { status: yNoAuth.status });

  const putHuawei = await yamlPut('huawei', snap.yaml);
  check('PUT /dashboard.yaml non-enroller 403', putHuawei.status === 403, { status: putHuawei.status });
  const putNoAuth = await rest('rig', 'PUT', '/dashboard.yaml', snap.yaml, { raw: true, noAuth: true, headers: { 'content-type': 'text/yaml' } });
  check('PUT /dashboard.yaml unauth 403', putNoAuth.status === 403, { status: putNoAuth.status });

  const doc0 = yaml.load(yHuawei.text);
  check('YAML doc shape: theme + pages + widgets with size{w,h}',
    typeof doc0.theme === 'string' && Array.isArray(doc0.pages) &&
    doc0.pages.every(p => Array.isArray(p.widgets) &&
      p.widgets.every(w => Number.isInteger(w.size?.w) && Number.isInteger(w.size?.h))),
    { pages: doc0.pages?.length, theme: doc0.theme });

  const badYaml = await yamlPut('rig', 'theme: phonebox\npages: [unclosed\n');
  check('PUT invalid YAML 400', badYaml.status === 400 && typeof badYaml.json?.error === 'string',
    { status: badYaml.status, error: badYaml.json?.error });

  const beforeErr = await rest('rig', 'GET', '/dashboard.yaml');
  const badTypeDoc = structuredClone(doc0);
  badTypeDoc.pages[0].widgets.push({ type: 'nope', title: 'Nope', size: { w: 1, h: 1 }, config: {} });
  const rBadType = await yamlPut('rig', yaml.dump(badTypeDoc));
  check('PUT unknown widget type 400 with path', rBadType.status === 400 &&
    rBadType.json?.error?.includes('unknown widget type') &&
    typeof rBadType.json?.path === 'string', { status: rBadType.status, error: rBadType.json?.error, path: rBadType.json?.path });
  const badSizeDoc = structuredClone(doc0);
  badSizeDoc.pages[0].widgets.push({ type: 'clock', title: 'Bad Size', size: { w: 9, h: 1 }, config: {} });
  const rBadSize = await yamlPut('rig', yaml.dump(badSizeDoc));
  check('PUT bad widget size 400', rBadSize.status === 400 && rBadSize.json?.error?.includes('bad_size'),
    { status: rBadSize.status, error: rBadSize.json?.error });
  const badThemeDoc = structuredClone(doc0);
  badThemeDoc.theme = 'custom:missing';
  const rBadTheme = await yamlPut('rig', yaml.dump(badThemeDoc));
  check('PUT unknown theme 400', rBadTheme.status === 400 && rBadTheme.json?.error?.includes('unknown theme'),
    { status: rBadTheme.status, error: rBadTheme.json?.error });
  const badThemeTok = structuredClone(doc0);
  badThemeTok.themes = { broken: { name: 'Broken', ...VALID_TOKENS, accent: 'pink' } };
  const rBadThemeTok = await yamlPut('rig', yaml.dump(badThemeTok));
  check('PUT invalid theme tokens 400', rBadThemeTok.status === 400, { status: rBadThemeTok.status });
  const afterErr = await rest('rig', 'GET', '/dashboard.yaml');
  check('validation failures apply NO changes', afterErr.text === beforeErr.text,
    { same: afterErr.text === beforeErr.text });

  // Round-trip the exact live document (after the temp widgets from §2).
  const yLive = await rest('rig', 'GET', '/dashboard.yaml');
  const rt = await yamlPut('rig', yLive.text);
  check('PUT /dashboard.yaml round-trip 200 {ok,theme,pages,widgets}', rt.status === 200 &&
    rt.json?.ok === true && typeof rt.json?.theme === 'string' &&
    Array.isArray(rt.json?.pages) && Array.isArray(rt.json?.widgets),
    { status: rt.status, theme: rt.json?.theme, pages: rt.json?.pages?.length, widgets: rt.json?.widgets?.length });
  const yAfterRt = await rest('rig', 'GET', '/dashboard.yaml');
  check('round-trip is byte-identical', yAfterRt.text === yLive.text);

  // Add a theme + page + widget through the document.
  const doc1 = structuredClone(doc0);
  const wCount0 = doc1.pages.reduce((n, p) => n + p.widgets.length, 0);
  doc1.themes = { 'cm-yaml-theme': { name: 'CM YAML Theme', ...VALID_TOKENS, accent: '#FFAA00' } };
  doc1.theme = 'custom:cm-yaml-theme';
  doc1.pages.push({
    name: 'CM Temp', icon: '✦',
    widgets: [{ type: 'clock', title: 'CM Clock', icon: '◷', color: '#22D3EE', size: { w: 1, h: 3 }, config: { note: 'hi' } }],
  });
  const put1 = await yamlPut('rig', yaml.dump(doc1));
  check('PUT doc with themes map + custom theme + new page/widget 200', put1.status === 200 &&
    put1.json?.theme === 'custom:cm-yaml-theme', { status: put1.status, error: put1.json?.error });
  const th1 = await rest('rig', 'GET', '/themes');
  const cmTheme = th1.json?.custom?.find(t => t.id === 'cm-yaml-theme');
  check('themes map created custom theme (name+tokens)', !!cmTheme &&
    cmTheme.name === 'CM YAML Theme' && cmTheme.tokens?.accent === '#FFAA00');
  const themeNow1 = await rest('rig', 'GET', '/settings/theme');
  check('theme: custom:cm-yaml-theme became active', themeNow1.json?.theme === 'custom:cm-yaml-theme');
  const pages1 = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  const tempPage = pages1.find(p => p.name === 'CM Temp');
  check('new page created with icon', !!tempPage && tempPage.icon === '✦');
  const widgets1 = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  const cmClock = widgets1.find(w => w.title === 'CM Clock');
  check('new widget created: w=1 h=3 size=custom, icon/color into config', !!cmClock &&
    cmClock.w === 1 && cmClock.h === 3 && cmClock.size === 'custom' &&
    cmClock.config?.icon === '◷' && cmClock.config?.color === '#22D3EE' && cmClock.config?.note === 'hi',
    { widget: cmClock && normWidget(cmClock) });
  check('widget count grew by exactly 1', widgets1.length === wCount0 + 1,
    { before: wCount0, after: widgets1.length });

  // Full-document delete: PUT the original doc (no CM Temp page, no CM Clock)
  // + the theme — the temp page and widget must disappear.
  const docA = structuredClone(doc0);
  docA.themes = { 'cm-yaml-theme': { name: 'CM YAML Theme', ...VALID_TOKENS, accent: '#FFAA00' } };
  docA.theme = 'custom:cm-yaml-theme';
  const putA = await yamlPut('rig', yaml.dump(docA));
  const pagesA = (await rest('rig', 'GET', '/pages')).json?.pages || [];
  const widgetsA = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  check('full-document PUT deletes unlisted page', putA.status === 200 &&
    !pagesA.some(p => p.name === 'CM Temp'), { status: putA.status, pages: pagesA.map(p => p.name) });
  check('full-document PUT deletes unlisted widget', !widgetsA.some(w => w.title === 'CM Clock') &&
    widgetsA.length === wCount0, { count: widgetsA.length, want: wCount0 });
  check('theme custom:cm-yaml-theme active after PUT', (await rest('rig', 'GET', '/settings/theme')).json?.theme === 'custom:cm-yaml-theme');

  // Hand-written document (no ids): widgets matched by (page, type, title)
  // must reuse the existing rows — same ids, same count, no duplicates.
  const docB = structuredClone(docA);
  for (const p of docB.pages) for (const w of p.widgets) delete w.id;
  const putB = await yamlPut('rig', yaml.dump(docB));
  const widgetsB = (await rest('rig', 'GET', '/widgets')).json?.widgets || [];
  const idsA = widgetsA.map(w => w.id).sort();
  const idsB = widgetsB.map(w => w.id).sort();
  check('PUT without ids matches widgets by (page,type,title)', putB.status === 200 &&
    widgetsB.length === widgetsA.length && sameJson(idsA, idsB),
    { status: putB.status, before: widgetsA.length, after: widgetsB.length, sameIds: sameJson(idsA, idsB) });

  // Upsert the custom theme through the themes map (name change).
  const docC = structuredClone(docA);
  docC.themes = { 'cm-yaml-theme': { name: 'CM YAML Theme v2', ...VALID_TOKENS, accent: '#00FF00' } };
  const putC = await yamlPut('rig', yaml.dump(docC));
  const th3 = (await rest('rig', 'GET', '/themes')).json?.custom?.find(t => t.id === 'cm-yaml-theme');
  check('themes map upserts existing custom theme', putC.status === 200 && !!th3 &&
    th3.name === 'CM YAML Theme v2' && th3.tokens?.accent === '#00FF00', { status: putC.status });

  // A widget matched by id keeps its id and can be resized/recoloured.
  const docD = structuredClone(docA);
  const target = docD.pages[0].widgets[0];
  target.size = { w: 1, h: 3 };
  target.color = '#FFB454';
  const putD = await yamlPut('rig', yaml.dump(docD));
  const w4 = (await rest('rig', 'GET', '/widgets')).json?.widgets?.find(w => w.id === target.id);
  check('PUT matches widget by id (resize + recolour)', putD.status === 200 && !!w4 &&
    w4.w === 1 && w4.h === 3 && w4.config?.color === '#FFB454', { status: putD.status, widget: w4 && normWidget(w4) });

  // ======================= 4) studio plumbing =============================
  const sessNoAuth = await rest('rig', 'POST', '/studio/session', {}, { noAuth: true });
  check('POST /studio/session unauth 403', sessNoAuth.status === 403, { status: sessNoAuth.status });
  const sess = await rest('rig', 'POST', '/studio/session', {});
  const token = sess.json?.token;
  const ttl = Date.parse(sess.json?.expires_at) - Date.now();
  check('POST /studio/session → 32-hex token, url#t=, 2h expiry', sess.status === 200 &&
    /^[0-9a-f]{32}$/.test(token || '') && sess.json?.url === `https://mind.kranium.me/studio#t=${token}` &&
    ttl > 7_100_000 && ttl <= 7_200_000,
    { status: sess.status, ttl_s: Math.round(ttl / 1000), url: sess.json?.url?.slice(0, 60) });

  const studioHeaders = { 'x-studio-token': token };
  const sw = await rest('rig', 'GET', '/widgets', undefined, { noAuth: true, headers: studioHeaders });
  check('GET /widgets with x-studio-token 200', sw.status === 200 &&
    Array.isArray(sw.json?.widgets), { status: sw.status });
  const sy = await rest('rig', 'GET', '/dashboard.yaml', undefined, { noAuth: true, headers: studioHeaders });
  check('GET /dashboard.yaml with x-studio-token 200', sy.status === 200 && sy.contentType.includes('text/yaml'),
    { status: sy.status });
  const badTok = await rest('rig', 'GET', '/widgets', undefined, { noAuth: true,
    headers: { 'x-studio-token': '0'.repeat(32) } });
  check('GET /widgets bad studio token 403', badTok.status === 403, { status: badTok.status, error: badTok.json?.error });
  const malTok = await rest('rig', 'GET', '/widgets', undefined, { noAuth: true, headers: { 'x-studio-token': 'nope' } });
  check('GET /widgets malformed studio token 403', malTok.status === 403, { status: malTok.status });

  const sSess = await rest('rig', 'GET', '/studio/session', undefined, { noAuth: true, headers: studioHeaders });
  check('GET /studio/session identity {device,can_enroll,expires_at}', sSess.status === 200 &&
    sSess.json?.device === 'rig' && sSess.json?.can_enroll === true &&
    sSess.json?.expires_at === sess.json?.expires_at,
    { status: sSess.status, body: sSess.json });
  const sSessNoAuth = await rest('rig', 'GET', '/studio/session', undefined, { noAuth: true });
  check('GET /studio/session unauth 403', sSessNoAuth.status === 403, { status: sSessNoAuth.status });

  // Non-enroller token: reads work, writes are 403 (same can_enroll rules).
  const sessH = await rest('huawei', 'POST', '/studio/session', {});
  const hTok = { 'x-studio-token': sessH.json?.token };
  const hRead = await rest('huawei', 'GET', '/widgets', undefined, { noAuth: true, headers: hTok });
  const hWrite = await rest('huawei', 'POST', '/themes', { name: 'Hack', tokens: VALID_TOKENS },
    { noAuth: true, headers: hTok });
  const hSess = await rest('huawei', 'GET', '/studio/session', undefined, { noAuth: true, headers: hTok });
  check('studio token: non-enroller reads 200 / writes 403 / session can_enroll=false',
    hRead.status === 200 && hWrite.status === 403 && hSess.json?.can_enroll === false,
    { read: hRead.status, write: hWrite.status, can_enroll: hSess.json?.can_enroll });

  // Static routes (studio/ is owned by the parallel frontend agent; adapt if
  // it has not landed yet).
  const hasIndex = existsSync(join(ROOT, 'studio', 'index.html'));
  const idx = await fetch(BASE + '/studio');
  const idxCt = idx.headers.get('content-type') || '';
  if (hasIndex) {
    check('GET /studio → 200 text/html', idx.status === 200 && idxCt.includes('text/html'),
      { status: idx.status, ct: idxCt });
  } else {
    check('GET /studio → 404 until studio/index.html lands (Agent B)', idx.status === 404,
      { status: idx.status });
  }
  const vend = await fetch(BASE + '/studio/vendor/js-yaml.min.js');
  const vendText = await vend.text();
  check('GET /studio/vendor/js-yaml.min.js 200 js', vend.status === 200 &&
    (vend.headers.get('content-type') || '').includes('javascript') && vendText.includes('jsyaml'),
    { status: vend.status, ct: vend.headers.get('content-type'), bytes: vendText.length });
  const trav = await fetch(BASE + '/studio/%2e%2e/server.mjs');
  check('GET /studio traversal blocked (400/404)', trav.status === 400 || trav.status === 404,
    { status: trav.status });
  const missing = await fetch(BASE + '/studio/nope-does-not-exist.js');
  check('GET /studio/missing 404', missing.status === 404, { status: missing.status });

  // ======================= 5) restore ====================================
  await restore(snap);
  const after = await snapshot();
  const widgetsSame = sameJson(after.widgets.map(normWidget).sort((a, b) => a.id.localeCompare(b.id)),
    snap.widgets.map(normWidget).sort((a, b) => a.id.localeCompare(b.id)));
  check('cleanup: pages restored (ids/names/icons/positions)',
    sameJson(after.pages, snap.pages), { before: snap.pages, after: after.pages });
  check('cleanup: widgets restored (ids/w/h/size/page/position/config/enabled)', widgetsSame,
    { before: snap.widgets.length, after: after.widgets.length });
  check('cleanup: theme restored', after.theme === snap.theme, { theme: after.theme });
  check('cleanup: no leftover custom themes', after.themes.length === 0,
    { custom: after.themes.map(t => t.id) });

  console.log(JSON.stringify({ ok: failed === 0, checks: results.length, failed }));
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => {
  console.error(e);
  console.log(JSON.stringify({ ok: false, error: String(e?.stack || e) }));
  process.exit(1);
});
