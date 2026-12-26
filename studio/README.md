# Mastermind Studio

Browser designer for Mastermind dashboards — the "PhoneBox website" experience.
Vanilla ES modules, **no build step, no framework, no CDN**. Everything is served
from this directory by the hub (`GET /studio` → `index.html`, `GET /studio/*` →
static files).

```
studio/
  index.html            shell (top bar, palette, stage, inspector, drawer, toasts)
  style.css             app chrome + phone canvas + all responsive/sheet rules
  app.js                entry: reads #t= token, boots UI, loads the hub state
  js/api.js             fetch wrapper; adds x-studio-token to every call
  js/store.js           state, undo/redo, dirty tracking, save pipeline, theme/YAML calls
  js/widgets.js         per-type live preview renderers (same payloads as /widgets/data)
  js/grid.js            pointer gestures: select, drag-reorder, corner resize, palette drag
  js/ui.js              DOM rendering + event wiring (top bar, palette, inspector, drawer, YAML)
  js/bus.js             toast event bus
  dev/                  DEV-ONLY mock hub + smoke tests + screenshots (not loaded by the app)
```

## Open it

1. **From the app (normal):** Settings → **Open Studio**. The app calls
   `POST /studio/session` with device auth and opens the returned
   `https://mind.kranium.me/studio#t=<token>` (2 h TTL).
2. **Manually:** mint a session with device auth and open the returned `url`.
3. **Without a hub:** `node studio/dev/mock-server.mjs` →
   <http://127.0.0.1:3999/studio/#t=devtoken> (see `dev/README.md`).

The token lives only in the URL fragment (`#t=…`); `js/api.js` sends it as
`x-studio-token` on every request. If it is missing or expired the page shows a
"reopen Studio from the app" state with a retry button.

## What it does

- **Pages** — tabs with add / rename / delete (delete moves widgets to the first
  remaining page; the last page cannot be deleted).
- **Palette** — the 11 hub widget types with `requires` hints + search. Click or
  drag a type onto the phone to append it to the current page. Templates list
  with **Append** / **Replace** (confirm modal).
- **Phone canvas** — a 390×844 screen in a 412×866 frame, scaled to fit the
  stage. Backdrop, blobs, cards, borders, blur, radius, glass, shadows and
  accents all come from the active theme tokens. Live data is polled from
  `GET /widgets/data` every 5 s; every widget type has a faithful preview.
- **Grid** — 4 columns × 112 px rows. Click selects (accent ring); drag reorders
  with a dashed placeholder and autoscroll; the bottom-right handle resizes to
  w 1..4 / h 1..3 with live snapped preview (Esc cancels, drop outside = no-op).
- **Inspector** — title, icon glyph, colour swatches + hex, w/h steppers, page
  move, duplicate, delete, and an **Advanced config (JSON)** escape hatch
  (validated for `color`/`icon`). With nothing selected it edits the page
  (name / icon / delete).
- **Theme editor** — drawer with every token: 12 colour pickers + hex inputs,
  sliders for `cardTint`, `blur`, `radius`, `glass`, a `shadow` segmented control,
  live preview on the phone and a swatch preview. **Save as theme** → `POST
  /themes` then `PUT /settings/theme`; custom themes can be updated (`PATCH`) or
  deleted (`DELETE`, resets to PhoneBox). Built-ins are read-only.
- **YAML tab** — loads `GET /dashboard.yaml`, validates locally with
  `window.jsyaml` (served by the hub at `/studio/vendor/js-yaml.min.js`), applies
  with `PUT /dashboard.yaml` (atomic, errors shown with the hub's `error` + `path`),
  plus **Download .yaml**, **Load file** and **Reload**.
- **Save** — dirty dot + button state. Saves pages + existing widgets with
  `POST /widgets/layout`, creates new widgets with `POST /widgets`, patches
  changed titles, deletes removed widgets/pages, then re-reads the hub so the
  Studio shows server ids. Result is a toast; failures resync from the hub.
- **Preview** — hides all chrome, leaves the live phone centered; Esc exits.
- **Shortcuts** — `Delete`/`Backspace` removes the selection, `Ctrl/⌘ Z` undo,
  `Ctrl/⌘ Shift Z` (or `Ctrl+Y`) redo, `Ctrl/⌘ S` save, `Esc` closes
  drawer/sheets/preview or clears the selection. `Ctrl/⌘ Enter` applies YAML.
- **Responsive** — 3 panes ≥1100 px. Below 1100 px the palette and inspector
  become bottom sheets (tap a card to open the inspector); below 760 px the top
  bar is two compact rows and the phone scales to fit 390×844.

## API used

`GET /studio/session`, `GET /widgets`, `GET /widgets/data` (5 s poll),
`GET /pages`, `GET /themes`, `POST/PATCH/DELETE /themes`,
`GET/PUT /settings/theme`, `GET/PUT /dashboard.yaml`, `GET /templates`,
`POST /templates/:id/apply`, `POST /widgets`, `PATCH /widgets/:id`,
`DELETE /widgets/:id`, `POST /widgets/layout`, `POST /pages` is **not** used
(pages are created by the layout upsert / deleted with `DELETE /pages/:id`).

### Assumptions / notes for the hub

- **Per-widget `icon`/`color` live in `config`** (`config.icon`, `config.color`);
  the Studio reads and writes them there. The v0.25.0 hub's widget JSON does not
  expose top-level `icon`/`color` (the shared contract listed them); the Studio
  tolerates both, but adding them would make the JSON match the contract.
- **Active theme** is read from `GET /settings/theme` (already in the hub);
  theme changes from the select apply immediately with `PUT /settings/theme`.
- **Templates**: `GET /templates` returns `pages` as an array of names in the
  current hub; the Studio only uses the count. Apply uses the existing
  `POST /templates/:id/apply {mode}` route (replace/append).
- **Token interpretation** (matches the Android renderer): `cardTint` = alpha %
  of `card` over the backdrop (gradient tint → tint×0.6), `blur` = px blur of the
  backdrop blobs, `glass` = card frost strength (backdrop blur + top highlight),
  `radius` = card radius px, `shadow` = `soft | none | neumorph`. Colours with a
  light `bg` (luminance > 0.56) hide the blobs and use a flat card.
- `PUT /dashboard.yaml` bodies are sent as `text/yaml; charset=utf-8`.

## Dev harness

See `dev/README.md`. Screenshots of the verified flows live in `dev/shots/`.
