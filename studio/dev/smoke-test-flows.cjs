// DEV-ONLY Playwright smoke test for the Studio. Not part of the app.
// Start the mock hub first:  node studio/dev/mock-server.mjs
// Then:  CHROMIUM_PATH=/usr/bin/chromium PLAYWRIGHT_MODULE=/path/to/playwright node studio/dev/smoke-test-flows.cjs
// Screenshots land in studio/dev/shots (override with STUDIO_SHOTS=dir).
// Covers: template append (confirm), page add/rename/delete + save, YAML download/load/apply,
// custom theme create + delete, mobile load after YAML replace. Restart the mock before running.
let chromium;
try { ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')); }
catch { console.error('Playwright not found. Install it or set PLAYWRIGHT_MODULE=/path/to/playwright'); process.exit(2); }
const fs = require('fs');
const path = require('path');
const OUT = process.env.STUDIO_SHOTS || path.join(__dirname, 'shots');
const URL = process.env.STUDIO_URL || 'http://127.0.0.1:3999/studio/#t=devtoken';
const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'], executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(m.text()); });
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 1. template append (confirm modal)
  await page.locator('[data-act="tpl-append"]').first().click();
  await page.waitForTimeout(300);
  check('template: confirm modal opens', await page.locator('.modal-root.open').count() === 1);
  await page.screenshot({ path: `${OUT}/30-template-confirm.png` });
  await page.locator('.modal-root .btn', { hasText: 'Append' }).click();
  await page.waitForTimeout(1000);
  check('template: append adds a page', await page.locator('.tab').count() === 3, String(await page.locator('.tab').count()));
  check('template: append adds 5 widgets to the hub', await page.evaluate(async () => (await (await fetch('/widgets', { headers: { 'x-studio-token': 'devtoken' } })).json()).widgets.length) === 17);
  await page.screenshot({ path: `${OUT}/31-template-appended.png` });

  // 2. add page
  await page.locator('.tab-add').click();
  await page.waitForTimeout(250);
  await page.locator('#modalInput').fill('Work');
  await page.locator('.modal-root .btn.primary').click();
  await page.waitForTimeout(400);
  check('page: add creates an active tab', (await page.locator('.tab.active').innerText()).includes('Work'));
  check('page: empty state shown', await page.locator('.wempty').count() === 1);
  await page.screenshot({ path: `${OUT}/32-empty-page.png` });

  // 3. rename page
  await page.locator('.tab.active [data-act="rename-page"]').click();
  await page.waitForTimeout(250);
  await page.locator('#modalInput').fill('Studio');
  await page.locator('.modal-root .btn.primary').click();
  await page.waitForTimeout(350);
  check('page: rename updates tab', (await page.locator('.tab.active').innerText()).includes('Studio'));

  // 4. delete page
  await page.locator('.tab.active [data-act="delete-page"]').click();
  await page.waitForTimeout(250);
  await page.locator('.modal-root .btn.danger').click();
  await page.waitForTimeout(400);
  check('page: delete removes tab', await page.locator('.tab').count() === 3);
  check('page: deletion leaves another page active', await page.locator('.wcard').count() > 0);

  // 5. save page changes
  await page.locator('[data-act="save"]').click();
  await page.waitForTimeout(1200);
  check('save: pages persisted', await page.evaluate(async () => (await (await fetch('/pages', { headers: { 'x-studio-token': 'devtoken' } })).json()).pages.length) === 3);
  check('save: dirty cleared', await page.locator('.dirty-dot').count() === 0);

  // 6. YAML download
  await page.locator('[data-act="yaml"]').click();
  await page.waitForSelector('#yamlText');
  await page.waitForTimeout(500);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-act="yaml-download"]').click(),
  ]);
  check('yaml: download filename', download.suggestedFilename() === 'dashboard.yaml', download.suggestedFilename());
  const dlPath = await download.path();
  const dlText = fs.readFileSync(dlPath, 'utf8');
  check('yaml: downloaded content has pages + size', dlText.includes('pages:') && dlText.includes('size:'), `${dlText.length} chars`);

  // 7. YAML load local file → apply
  const mini = `theme: phonebox\npages:\n  - name: Home\n    icon: "⌂"\n    widgets:\n      - type: clock\n        title: Clock\n        icon: "◷"\n        size: {w: 2, h: 1}\n        config: {}\n`;
  await page.locator('input[type=file]').setInputFiles({ name: 'mini.yaml', mimeType: 'text/yaml', buffer: Buffer.from(mini) });
  await page.waitForTimeout(400);
  check('yaml: load file fills editor', (await page.locator('#yamlText').inputValue()).includes('title: Clock'));
  await page.locator('[data-act="yaml-apply"]').click();
  await page.waitForTimeout(1200);
  if (await page.locator('.modal-root.open').count()) {
    await page.locator('.modal-root .btn.danger, .modal-root .btn.primary').click();
    await page.waitForTimeout(1200);
  }
  await page.waitForTimeout(500);
  check('yaml: apply replaces dashboard', await page.locator('.wcard').count() === 1, String(await page.locator('.wcard').count()));
  check('yaml: applied widget is the clock', (await page.locator('.wcard').getAttribute('data-type')) === 'clock');
  await page.screenshot({ path: `${OUT}/33-yaml-mini-applied.png` });

  // 8. theme create + delete custom
  await page.locator('[data-act="theme"]').click();
  await page.waitForTimeout(450);
  await page.locator('#themeName').fill('Temp Theme');
  await page.locator('[data-act="theme-saveas"]').click();
  await page.waitForTimeout(900);
  check('theme: custom created', (await page.locator('#themeSelect').inputValue()) === 'custom:temp-theme', await page.locator('#themeSelect').inputValue());
  await page.locator('[data-act="theme-delete"]').click();
  await page.waitForTimeout(250);
  await page.locator('.modal-root .btn.danger').click();
  await page.waitForTimeout(900);
  check('theme: delete resets to phonebox', (await page.locator('#themeSelect').inputValue()) === 'phonebox', await page.locator('#themeSelect').inputValue());
  check('theme: deleted theme removed from select', !(await page.locator('#themeSelect option').allInnerTexts()).includes('Temp Theme'));
  await page.locator('[data-act="close-drawer"]').click();
  await page.waitForTimeout(300);

  // 9. empty-state preview screenshot at mobile width (page without widgets)
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await mob.goto(URL, { waitUntil: 'networkidle' });
  await mob.waitForTimeout(1000);
  check('mobile: loads after YAML replace', await mob.locator('.wcard').count() === 1);
  await mob.screenshot({ path: `${OUT}/34-mobile-after-yaml.png` });

  console.log('ERRORS:', JSON.stringify(logs));
  const failed = results.filter(r => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log('FAILED:', failed.map(f => f.name).join('; '));
  await browser.close();
  process.exit(failed.length || logs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
