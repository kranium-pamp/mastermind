// DEV-ONLY Playwright smoke test for the Studio. Not part of the app.
// Start the mock hub first:  node studio/dev/mock-server.mjs
// Then:  CHROMIUM_PATH=/usr/bin/chromium PLAYWRIGHT_MODULE=/path/to/playwright node studio/dev/smoke-test.cjs
// Screenshots land in studio/dev/shots (override with STUDIO_SHOTS=dir).
// Covers: load, select, resize, reorder, undo/redo, theme switch, theme editor + custom theme,
// YAML round-trip, palette add, save, reload persistence, pages, preview, mobile sheets.
let chromium;
try { ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')); }
catch { console.error('Playwright not found. Install it or set PLAYWRIGHT_MODULE=/path/to/playwright'); process.exit(2); }
const fs = require('fs');
const path = require('path');
const OUT = process.env.STUDIO_SHOTS || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.STUDIO_URL || 'http://127.0.0.1:3999/studio/#t=devtoken';

const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'], executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console.error] ${m.text()}`); });
  page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  // 1. load
  check('load: 8 widgets on Home', await page.locator('.wcard').count() === 8);
  check('load: palette has 11 types', await page.locator('.pal-item').count() === 11);
  check('load: templates listed', await page.locator('.tpl').count() === 2);
  check('load: boot hidden', !(await page.locator('#boot').isVisible()));
  check('load: no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.screenshot({ path: `${OUT}/01-desktop-load.png` });

  // 2. select
  await page.locator('.wcard[data-id="system"]').click();
  await page.waitForTimeout(250);
  check('select: card has accent ring class', await page.locator('.wcard[data-id="system"]').evaluate(el => el.classList.contains('selected')));
  check('select: inspector shows System', (await page.locator('.insp-type').innerText()) === 'System');
  check('select: title input populated', await page.locator('#inspTitle').inputValue() === 'System');
  await page.screenshot({ path: `${OUT}/02-desktop-select.png` });

  // 3. resize pm2 (2x1 -> 3x2) by dragging the corner handle
  await page.locator('.wcard[data-id="pm2"]').click();
  await page.waitForTimeout(200);
  const handle = page.locator('.wcard[data-id="pm2"] .w-handle');
  const hb = await handle.boundingBox();
  const before = await page.locator('.wcard[data-id="pm2"]').evaluate(el => [el.dataset.w, el.dataset.h]);
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 45, hb.y + hb.height / 2 + 55, { steps: 6 });
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}/03-desktop-resizing.png` });
  await page.mouse.move(hb.x + hb.width / 2 + 95, hb.y + hb.height / 2 + 115, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await page.locator('.wcard[data-id="pm2"]').evaluate(el => [el.dataset.w, el.dataset.h]);
  check('resize: pm2 2x1 -> 3x2', before.join('x') === '2x1' && after.join('x') === '3x2', `${before} -> ${after}`);
  check('resize: inspector steppers reflect size', (await page.locator('.stepper .sv b').allInnerTexts()).join('x') === '3x2');
  check('resize: dirty indicator shown', await page.locator('.dirty-dot').count() === 1);
  await page.screenshot({ path: `${OUT}/04-desktop-resized.png` });

  // 4. reorder: drag system (2x2) to the top (over Processes)
  const orderBefore = await page.locator('.wcard').evaluateAll(els => els.map(e => e.dataset.id));
  const src = await page.locator('.wcard[data-id="system"]').boundingBox();
  const dst = await page.locator('.wcard[data-id="processes"]').boundingBox();
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 - 10, src.y + src.height / 2 - 30, { steps: 4 });
  await page.mouse.move(dst.x + 60, dst.y + 30, { steps: 10 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/05-desktop-dragging.png` });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const orderAfter = await page.locator('.wcard').evaluateAll(els => els.map(e => e.dataset.id));
  check('reorder: system moved to front', orderAfter[0] === 'system' && orderBefore[0] === 'processes', `${orderBefore.slice(0, 3)} -> ${orderAfter.slice(0, 3)}`);
  check('reorder: widget count unchanged', orderAfter.length === 8);
  await page.screenshot({ path: `${OUT}/06-desktop-reordered.png` });

  // 5. undo / redo
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const orderUndo = await page.locator('.wcard').evaluateAll(els => els.map(e => e.dataset.id));
  check('undo: reorder reverted', orderUndo[0] === 'processes', orderUndo.slice(0, 3).join(','));
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(300);
  const orderRedo = await page.locator('.wcard').evaluateAll(els => els.map(e => e.dataset.id));
  check('redo: reorder re-applied', orderRedo[0] === 'system', orderRedo.slice(0, 3).join(','));

  // 6. theme change via select
  await page.selectOption('#themeSelect', 'amoled');
  await page.waitForTimeout(500);
  const bg = await page.locator('#screen').evaluate(el => el.style.getPropertyValue('--t-bg'));
  check('theme: AMOLED applied to screen', bg.toUpperCase() === '#000000', bg);
  check('theme: toast shown', (await page.locator('.toast').allInnerTexts()).join(' ').includes('AMOLED'));
  await page.screenshot({ path: `${OUT}/07-desktop-amoled.png` });

  // 7. theme editor drawer + live token + save as custom
  await page.locator('[data-act="theme"]').click();
  await page.waitForTimeout(450);
  check('drawer: open', await page.locator('#themeDrawer').evaluate(el => el.classList.contains('open')));
  check('drawer: 12 colour tokens', await page.locator('#themeDrawer .token-row').count() === 12);
  check('drawer: 4 sliders', await page.locator('#themeDrawer input[type=range]').count() === 4);
  await page.screenshot({ path: `${OUT}/08-desktop-theme-drawer.png` });
  // change accent hex + blur slider
  const accentInput = page.locator('#themeDrawer [data-token-hex="accent"]');
  await accentInput.fill('#3DD6C6');
  await accentInput.dispatchEvent('input');
  await page.waitForTimeout(250);
  check('drawer: live accent applies to phone', (await page.locator('#screen').evaluate(el => el.style.getPropertyValue('--t-accent'))) === '#3DD6C6');
  await page.locator('#themeDrawer input[data-token-range="blur"]').evaluate(el => { el.value = '60'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(250);
  check('drawer: blur slider live', (await page.locator('#screen').evaluate(el => el.style.getPropertyValue('--t-blur'))) === '60');
  await page.locator('#themeName').fill('Studio Test');
  await page.locator('[data-act="theme-saveas"]').click();
  await page.waitForTimeout(900);
  const themeVal = await page.locator('#themeSelect').inputValue();
  check('drawer: saved custom theme becomes active', themeVal.startsWith('custom:'), themeVal);
  check('drawer: custom theme listed', (await page.locator('#themeSelect option').allInnerTexts()).includes('Studio Test'));
  await page.screenshot({ path: `${OUT}/09-desktop-custom-theme.png` });
  await page.locator('[data-act="close-drawer"]').click();
  await page.waitForTimeout(400);

  // 8. YAML view round-trip
  await page.locator('[data-act="yaml"]').click();
  await page.waitForSelector('#yamlText', { timeout: 5000 });
  await page.waitForTimeout(500);
  const yamlText = await page.locator('#yamlText').inputValue();
  check('yaml: document loaded', yamlText.includes('theme:') && yamlText.includes('pages:'), `${yamlText.length} chars`);
  check('yaml: contains w/h sizes', /size:/.test(yamlText) && /w: 4/.test(yamlText));
  await page.screenshot({ path: `${OUT}/10-desktop-yaml.png` });
  // local validation error
  await page.locator('#yamlText').fill('theme: [unclosed');
  await page.locator('[data-act="yaml-apply"]').click();
  await page.waitForTimeout(400);
  check('yaml: local parse error shown', await page.locator('.yaml-error').count() === 1);
  await page.screenshot({ path: `${OUT}/11-desktop-yaml-error.png` });
  // valid round-trip: rename PM2 title
  await page.locator('#yamlText').fill(yamlText.replace('title: PM2', 'title: PM2 daemon'));
  await page.locator('[data-act="yaml-apply"]').click();
  await page.waitForTimeout(300);
  // dirty confirm modal?
  if (await page.locator('.modal-root.open').count()) {
    await page.locator('.modal-root .btn.danger, .modal-root .btn.primary').click();
    await page.waitForTimeout(900);
  }
  await page.waitForTimeout(600);
  check('yaml: returned to design view', await page.locator('.wcard').count() > 0);
  check('yaml: server change visible in preview', (await page.locator('#wgrid').innerText()).includes('PM2 DAEMON'));
  await page.screenshot({ path: `${OUT}/12-desktop-yaml-applied.png` });

  // 9. add from palette + save
  const beforeAdd = await page.locator('.wcard').count();
  await page.locator('.pal-item[data-type="fleet"]').click();
  await page.waitForTimeout(350);
  check('palette: click adds a widget', await page.locator('.wcard').count() === beforeAdd + 1, `${beforeAdd} -> ${await page.locator('.wcard').count()}`);
  check('palette: new widget selected', (await page.locator('.insp-type').innerText()) === 'Fleet');
  await page.screenshot({ path: `${OUT}/13-desktop-added.png` });
  await page.locator('[data-act="save"]').click();
  await page.waitForTimeout(1400);
  const toasts = (await page.locator('.toast').allInnerTexts()).join(' | ');
  check('save: success toast', /Saved/.test(toasts), toasts.slice(0, 120));
  check('save: dirty cleared', await page.locator('.dirty-dot').count() === 0);
  const apiWidgets = await page.evaluate(async () => (await fetch('/widgets', { headers: { 'x-studio-token': 'devtoken' } })).json());
  check('save: hub has the new fleet widget', apiWidgets.widgets.some(w => w.type === 'fleet' && w.page === 0), `total ${apiWidgets.widgets.length}`);
  const fleetW = apiWidgets.widgets.find(w => w.type === 'fleet' && w.page === 0);
  check('save: hub stored size w/h', fleetW && fleetW.w === 2 && fleetW.h === 1, fleetW ? `${fleetW.w}x${fleetW.h}` : 'none');
  await page.screenshot({ path: `${OUT}/14-desktop-saved.png` });

  // 9b. reload: custom theme + saved layout survive
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  check('reload: custom theme still active', (await page.locator('#themeSelect').inputValue()) === 'custom:studio-test', await page.locator('#themeSelect').inputValue());
  check('reload: custom theme tokens applied', (await page.locator('#screen').evaluate(el => el.style.getPropertyValue('--t-accent'))) === '#3DD6C6');
  check('reload: saved layout persisted (9 widgets)', await page.locator('.wcard').count() === 9, String(await page.locator('.wcard').count()));

  // 10. Media page preview
  await page.locator('.tab[data-id="1"]').click();
  await page.waitForTimeout(400);
  check('pages: Media tab shows 4 widgets', await page.locator('.wcard').count() === 4);
  await page.screenshot({ path: `${OUT}/15-desktop-media-page.png` });

  // 11. preview mode
  await page.locator('.tab[data-id="0"]').click();
  await page.waitForTimeout(300);
  await page.locator('[data-act="preview"]').click();
  await page.waitForTimeout(500);
  check('preview: body class set', await page.evaluate(() => document.body.classList.contains('preview')));
  await page.screenshot({ path: `${OUT}/16-desktop-preview.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('preview: Escape exits', await page.evaluate(() => !document.body.classList.contains('preview')));

  // 12. delete via keyboard + undo
  await page.locator('.wcard[data-id="docker"]').click();
  await page.waitForTimeout(200);
  const nBeforeDel = await page.locator('.wcard').count();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  check('keyboard: Delete removes selection', await page.locator('.wcard').count() === nBeforeDel - 1);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  check('keyboard: undo restores widget', await page.locator('.wcard').count() === nBeforeDel);

  // ---------------- mobile 390x844 ----------------
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const mlogs = [];
  mob.on('console', m => { if (m.type() === 'error') mlogs.push(`[console.error] ${m.text()}`); });
  mob.on('pageerror', e => mlogs.push(`[pageerror] ${e.message}`));
  await mob.goto(URL, { waitUntil: 'networkidle' });
  await mob.waitForTimeout(1200);
  check('mobile: phone preview visible', await mob.locator('#phoneFrame').isVisible());
  check('mobile: no horizontal overflow', await mob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await mob.evaluate(() => `${document.documentElement.scrollWidth}/${window.innerWidth}`));
  const box = await mob.locator('#phoneFrame').boundingBox();
  check('mobile: phone fits viewport', box && box.width <= 390 && box.height <= 844 && box.y + box.height <= 844, box ? `${Math.round(box.width)}x${Math.round(box.height)} @y=${Math.round(box.y)}` : 'none');
  check('mobile: phone fully inside viewport', box && box.y >= 0 && box.y + box.height <= 844, box ? `bottom=${Math.round(box.y + box.height)}` : 'none');
  await mob.screenshot({ path: `${OUT}/20-mobile-load.png` });
  // tap select → inspector sheet opens
  await mob.locator('.wcard[data-id="pm2"]').click();
  await mob.waitForTimeout(600);
  check('mobile: inspector sheet opens on select', await mob.locator('#inspector').evaluate(el => el.classList.contains('open')));
  await mob.screenshot({ path: `${OUT}/21-mobile-inspector.png` });
  // stepper + width
  const w0 = await mob.locator('.stepper .sv b').first().innerText();
  await mob.locator('[data-act="w-inc"]').click();
  await mob.waitForTimeout(300);
  const w1 = await mob.locator('.stepper .sv b').first().innerText();
  check('mobile: width stepper works', Number(w1) === Number(w0) + 1, `${w0} -> ${w1}`);
  await mob.locator('#inspector [data-act="close-sheets"]').click();
  await mob.waitForTimeout(400);
  // palette sheet
  await mob.locator('[data-act="palette"]').click();
  await mob.waitForTimeout(500);
  check('mobile: palette sheet opens', await mob.locator('#palette').evaluate(el => el.classList.contains('open')));
  await mob.screenshot({ path: `${OUT}/22-mobile-palette.png` });
  const mBeforeAdd = await mob.locator('.wcard').count();
  await mob.locator('#palette .pal-item[data-type="clock"]').click();
  await mob.waitForTimeout(400);
  check('mobile: adding from sheet works', await mob.locator('.wcard').count() === mBeforeAdd + 1, `${mBeforeAdd} -> ${await mob.locator('.wcard').count()}`);
  await mob.locator('#palette [data-act="close-sheets"]').click();
  await mob.waitForTimeout(300);
  // theme drawer
  await mob.locator('[data-act="theme"]').click();
  await mob.waitForTimeout(500);
  check('mobile: theme drawer opens', await mob.locator('#themeDrawer').evaluate(el => el.classList.contains('open')));
  await mob.screenshot({ path: `${OUT}/23-mobile-theme.png` });
  await mob.locator('[data-act="close-drawer"]').click();
  await mob.waitForTimeout(400);

  console.log('\nDESKTOP ERRORS:', JSON.stringify(logs));
  console.log('MOBILE ERRORS:', JSON.stringify(mlogs));
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log('FAILED:', failed.map(f => f.name).join('; '));
  await browser.close();
  process.exit(failed.length || logs.length || mlogs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
