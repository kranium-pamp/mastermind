// Pointer interactions for the phone canvas: select, drag-reorder (animated
// placeholder + autoscroll), corner resize (snapped ghost), and palette drag.
import { S, selectWidget, moveWidget, setWidgetSize, addWidget, getWidget, widgetsOnPage, setSheet } from './store.js';
import { TYPE_GLYPH, esc } from './widgets.js';

const GAP = 10;
const ROW_H = 112;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

let activeDrag = null; // { kind: 'reorder' | 'resize' | 'palette', ... }

export function isDragging() { return !!activeDrag; }

function phoneScale(card) {
  const r = card.getBoundingClientRect();
  return card.offsetWidth > 0 ? r.width / card.offsetWidth : 1;
}

function makePlaceholder(card) {
  const ph = document.createElement('div');
  ph.className = 'wcard ph';
  ph.dataset.w = card.dataset.w;
  ph.dataset.h = card.dataset.h;
  ph.style.setProperty('--w', card.dataset.w);
  ph.style.setProperty('--h', card.dataset.h);
  ph.style.setProperty('--w-accent', card.style.getPropertyValue('--w-accent'));
  return ph;
}

function nearestInsertion(grid, placeholder, x, y) {
  const kids = [...grid.querySelectorAll('.wcard:not(.drag-ghost):not(.ph)')];
  if (!kids.length) { grid.appendChild(placeholder); return; }
  let best = null, bestD = Infinity, after = false;
  for (const kid of kids) {
    const r = kid.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    // vertical distance dominates: cards are wider than tall
    const d = Math.hypot((x - cx) * 0.55, (y - cy) * 1.0);
    if (d < bestD) {
      bestD = d; best = kid;
      after = (y > cy + r.height * 0.18) || (x > cx + r.width * 0.22 && y > cy - r.height * 0.2);
    }
  }
  if (!best) { grid.appendChild(placeholder); return; }
  best.insertAdjacentElement(after ? 'afterend' : 'beforebegin', placeholder);
}

function dropIndex(grid, placeholder) {
  const kids = [...grid.querySelectorAll('.wcard:not(.drag-ghost):not(.ph)')];
  let idx = 0;
  for (const kid of kids) {
    if (kid.compareDocumentPosition(placeholder) & Node.DOCUMENT_POSITION_FOLLOWING) idx++;
  }
  return idx;
}

// ---------------------------------------------------------------- reorder --
function startReorder(e, card) {
  if (S.preview || S.view !== 'design') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const id = card.dataset.id;
  if (!getWidget(id)) return;
  if (S.selection !== id) {
    // Selecting re-renders the stage; keep working on the fresh card node.
    selectWidget(id);
    const fresh = [...document.querySelectorAll('.wcard')].find(el => el.dataset.id === id);
    if (fresh) card = fresh;
  }

  const startX = e.clientX, startY = e.clientY;
  const accent = card.style.getPropertyValue('--w-accent');
  let dragging = false;
  let ghostRect = null, placeholder = null, grid = null, scrollEl = null, raf = 0;
  let lastX = startX, lastY = startY;

  const autoScroll = () => {
    if (!dragging || !scrollEl) return;
    const r = scrollEl.getBoundingClientRect();
    const edge = 64;
    if (lastY < r.top + edge) scrollEl.scrollTop -= Math.max(4, (r.top + edge - lastY) * 0.22);
    else if (lastY > r.bottom - edge) scrollEl.scrollTop += Math.max(4, (lastY - (r.bottom - edge)) * 0.22);
    raf = requestAnimationFrame(autoScroll);
  };

  const begin = () => {
    dragging = true;
    grid = card.closest('.wgrid');
    scrollEl = card.closest('.screen-scroll');
    if (!grid) return;
    ghostRect = card.getBoundingClientRect();
    placeholder = makePlaceholder(card);
    grid.insertBefore(placeholder, card);
    card.style.width = ghostRect.width + 'px';
    card.style.height = ghostRect.height + 'px';
    card.style.left = ghostRect.left + 'px';
    card.style.top = ghostRect.top + 'px';
    card.style.setProperty('--w', card.dataset.w);
    card.style.setProperty('--h', card.dataset.h);
    card.classList.add('drag-ghost');
    document.body.classList.add('is-dragging');
    activeDrag = { kind: 'reorder', id, card, placeholder, grid };
    lastX = startX; lastY = startY;
    raf = requestAnimationFrame(autoScroll);
  };

  const move = ev => {
    lastX = ev.clientX; lastY = ev.clientY;
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 7) return;
      begin();
    }
    if (!dragging) return;
    ev.preventDefault();
    card.style.transform = `translate(${ev.clientX - startX}px, ${ev.clientY - startY}px) scale(1.015)`;
    nearestInsertion(grid, placeholder, ev.clientX, ev.clientY);
  };

  const finish = (commit) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
    cancelAnimationFrame(raf);
    document.body.classList.remove('is-dragging');
    if (!dragging) {
      activeDrag = null;
      // A tap (no drag) on a narrow screen opens the inspector for that widget.
      if (window.matchMedia('(max-width: 1099px)').matches && !S.preview) setSheet('inspector');
      return;
    }
    const idx = placeholder ? dropIndex(grid, placeholder) : -1;
    placeholder?.remove();
    card.classList.remove('drag-ghost');
    card.style.cssText = '';
    card.style.setProperty('--w', card.dataset.w);
    card.style.setProperty('--h', card.dataset.h);
    if (accent) card.style.setProperty('--w-accent', accent);
    activeDrag = null;
    if (commit && idx >= 0) {
      const curW = getWidget(id);
      if (curW) {
        const list = widgetsOnPage(curW.page);
        const cur = list.findIndex(w => w.id === id);
        if (cur !== idx) moveWidget(id, curW.page, idx);
      }
    }
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = ev => { if (ev.key === 'Escape') { ev.preventDefault(); finish(false); } };

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
  activeDrag = { kind: 'reorder-pending', id };
}

// ----------------------------------------------------------------- resize --
function startResize(e, card) {
  if (S.preview || S.view !== 'design') return;
  e.preventDefault();
  e.stopPropagation();
  const id = card.dataset.id;
  if (!getWidget(id)) return;
  if (S.selection !== id) {
    selectWidget(id);
    const fresh = [...document.querySelectorAll('.wcard')].find(el => el.dataset.id === id);
    if (fresh) card = fresh;
  }
  const grid = card.closest('.wgrid');
  if (!grid) return;
  const wd = getWidget(id);
  if (!wd) return;
  const scale = phoneScale(card) || 1;
  const gridW = grid.offsetWidth;
  const colW = (gridW - GAP * 3) / 4;
  const startX = e.clientX, startY = e.clientY;
  const w0 = wd.w, h0 = wd.h;
  let nw = w0, nh = h0, moved = false;
  const badge = card.querySelector('.size-badge');

  card.classList.add('resizing');
  activeDrag = { kind: 'resize', id, card };

  const apply = () => {
    card.dataset.w = String(nw); card.dataset.h = String(nh);
    card.style.setProperty('--w', nw);
    card.style.setProperty('--h', nh);
    if (badge) badge.textContent = `${nw} × ${nh}`;
  };
  const move = ev => {
    ev.preventDefault();
    const dx = (ev.clientX - startX) / scale;
    const dy = (ev.clientY - startY) / scale;
    const cw = clamp(w0 + Math.round(dx / (colW + GAP)), 1, 4);
    const ch = clamp(h0 + Math.round(dy / (ROW_H + GAP)), 1, 3);
    if (cw !== nw || ch !== nh) { nw = cw; nh = ch; moved = true; apply(); }
  };
  const finish = (commit) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
    card.classList.remove('resizing');
    activeDrag = null;
    if (!commit) {
      nw = w0; nh = h0; apply();
      return;
    }
    if (moved) setWidgetSize(id, nw, nh);
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = ev => { if (ev.key === 'Escape') { ev.preventDefault(); finish(false); } };

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
}

// -------------------------------------------------------------- stage glue --
export function attachStage(stageEl) {
  stageEl.addEventListener('pointerdown', e => {
    const handle = e.target.closest?.('.w-handle');
    const card = e.target.closest?.('.wcard');
    if (handle && card) { startResize(e, card); return; }
    if (card && !card.classList.contains('ph')) { startReorder(e, card); return; }
    if (e.target.closest?.('.wgrid') || e.target.classList?.contains('wempty')) selectWidget(null);
  });
  // keyboard select on focused card (accessibility)
  stageEl.addEventListener('keydown', e => {
    const card = e.target.closest?.('.wcard');
    if (!card) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectWidget(card.dataset.id); }
  });
}

// ------------------------------------------------------------ palette drag --
export function attachPalette(paletteEl, { getScreen } = {}) {
  let suppressClick = false;
  paletteEl.addEventListener('click', e => {
    const item = e.target.closest?.('.pal-item');
    if (!item) return;
    if (suppressClick) { suppressClick = false; return; }
    addWidget(item.dataset.type);
  });

  paletteEl.addEventListener('pointerdown', e => {
    const item = e.target.closest?.('.pal-item');
    if (!item) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const type = item.dataset.type;
    const def = S.typeMap.get(type);
    if (!def) return;
    const startX = e.clientX, startY = e.clientY;
    let chip = null, dragging = false;
    let lastX = startX, lastY = startY;
    const screenEl = getScreen?.() || document.getElementById('screen');

    const begin = () => {
      dragging = true;
      activeDrag = { kind: 'palette', type };
      chip = document.createElement('div');
      chip.className = 'drag-chip';
      chip.innerHTML = `<span class="dc-glyph">${esc(TYPE_GLYPH[type] || '▦')}</span><span>${esc(def.name)}</span>`;
      document.body.appendChild(chip);
      document.body.classList.add('is-dragging');
    };
    const overScreen = () => {
      if (!screenEl) return false;
      const r = screenEl.getBoundingClientRect();
      return lastX >= r.left && lastX <= r.right && lastY >= r.top && lastY <= r.bottom;
    };
    const move = ev => {
      lastX = ev.clientX; lastY = ev.clientY;
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
        begin();
      }
      if (!dragging) return;
      ev.preventDefault();
      chip.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
      stageEl().classList.toggle('drop-target', overScreen());
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      document.body.classList.remove('is-dragging');
      stageEl().classList.remove('drop-target');
      chip?.remove();
      activeDrag = null;
      if (dragging) {
        suppressClick = true;
        if (overScreen()) addWidget(type);
        // swallow the synthetic click that follows the drag; expire the guard
        // shortly after in case no click is dispatched.
        setTimeout(() => { suppressClick = false; }, 400);
      }
    };
    const up = () => finish();
    const cancel = () => { dragging = false; finish(); };

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  });
}
function stageEl() { return document.getElementById('stage'); }
