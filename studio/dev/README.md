# Studio dev harness (dev-only)

Nothing here is loaded by the app. It exists so the Studio can be built and
verified without the live hub.

## Mock hub

```bash
node studio/dev/mock-server.mjs          # http://127.0.0.1:3999/studio/#t=devtoken
PORT=4001 node studio/dev/mock-server.mjs # optional port override
```

- Serves `studio/` as static files at `/studio` and `/studio/*` (same layout as
  the hub), plus `GET /studio/session`, `GET/POST /widgets`, `GET /widgets/data`,
  `GET /pages`, `GET /themes` + `POST/PATCH/DELETE /themes`,
  `GET/PUT /settings/theme`, `GET/PUT /dashboard.yaml`, `GET /templates`,
  `POST /templates/:id/apply`, `POST /widgets/layout`, `POST /widgets`,
  `PATCH/DELETE /widgets/:id`.
- Auth: any non-empty `x-studio-token` works; `bad` returns 403.
- Fixtures: 12 widgets over Home (8) and Media (4), the 4 built-in themes with
  the **same tokens as `server.mjs`**, 2 templates, and fake `/widgets/data`
  (values jitter on every poll so the preview feels live).
- `GET /dashboard.yaml` is emitted with js-yaml and `PUT` parses/validates it
  with the same rules as the hub (full-document replace, `themes:` map, w/h).
- The vendored `vendor/js-yaml.cjs` is js-yaml 3.15.2 (MIT), copied from a local
  checkout. The mock serves it at `/studio/vendor/js-yaml.min.js` so the Studio's
  local YAML validation works offline; the real hub serves
  `node_modules/js-yaml/dist/js-yaml.min.js` at that path.

State is in memory: restart the mock to reset fixtures.

## Smoke tests (headless Chromium via Playwright)

```bash
node studio/dev/mock-server.mjs &            # fresh fixtures
CHROMIUM_PATH=/usr/bin/chromium \
PLAYWRIGHT_MODULE=/path/to/playwright \
node studio/dev/smoke-test.cjs               # 52 checks

# restart the mock for clean fixtures, then:
CHROMIUM_PATH=/usr/bin/chromium \
PLAYWRIGHT_MODULE=/path/to/playwright \
node studio/dev/smoke-test-flows.cjs         # 19 checks
```

`PLAYWRIGHT_MODULE` is only needed if `playwright` is not resolvable from the
repo; `CHROMIUM_PATH` is only needed if Playwright's bundled Chromium is absent.
Screenshots are written to `studio/dev/shots/` (override with `STUDIO_SHOTS=dir`).

`smoke-test.cjs` covers load, select, resize (corner drag), reorder (drag +
placeholder), undo/redo, theme switch, theme editor live tokens + save custom,
YAML parse error + round-trip, palette add, save (toast + hub state), reload
persistence, page switch, preview, keyboard delete/undo, and the 390×844 mobile
layout (sheets, stepper, add from palette, theme drawer).

`smoke-test-flows.cjs` covers template append (confirm modal), page
add/rename/delete + save, YAML download/load/apply, custom theme create/delete,
and mobile reload after a YAML replace.

## Screenshots

`shots/` holds compressed snapshots from the last verified run:

| file | what it shows |
| --- | --- |
| `01-desktop-load.png` | 1440×900 load, 8 widgets on Home, palette + inspector |
| `02-desktop-select.png` | selected widget: accent ring, resize grip, inspector |
| `03-desktop-resizing.png` | live corner resize with size badge |
| `05-desktop-dragging.png` | drag ghost + dashed placeholder mid-reorder |
| `08-desktop-theme-drawer.png` | theme editor with all tokens + live preview |
| `10-desktop-yaml.png` | YAML tab (textarea, toolbar, help cards) |
| `16-desktop-preview.png` | preview mode (chrome hidden, phone centered) |
| `30-template-confirm.png` | template apply confirm modal |
| `20-mobile-load.png` | 390×844: two-row top bar, phone fits viewport |
| `21-mobile-inspector.png` | mobile inspector bottom sheet |
| `22-mobile-palette.png` | mobile palette bottom sheet |
| `23-mobile-theme.png` | mobile theme drawer |

The suite was also loaded read-only against the live hub
(`POST /studio/session` as `rig`, then the returned URL): 11 real widgets, 2
pages, the Neumorphism theme and `/widgets/data` rendered with zero console or
HTTP errors. No write calls were made against the live hub.
