/**
 * Pin / dock placement for the click-to-inspect InfoCard, shared by all three maps.
 * - 'auto'   : the original behaviour (card floats next to the clicked feature)
 * - docks    : left / right (vertically centred), top-left, top-right, bottom-left, bottom-right
 * - 'free'   : dropped anywhere by dragging the header
 * - 'sheet'  : phone bottom sheet (drag the header up/down to resize)
 * The choice is stored in localStorage so it survives clicks and reloads.
 */
import { useEffect, useState } from 'react';

declare global { interface Window { __tplCardDock?: CardPlacement } }

export type DockId = 'auto' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'free' | 'sheet';
export interface CardPlacement { dock: DockId; x?: number; y?: number; sheetH?: number }
export interface Box { left: number; top: number; right: number; bottom: number } // usable map area in container px
export interface Rect { left: number; top: number; width: number; height: number }

export const DOCK_OPTIONS: { id: DockId; label: string }[] = [
  { id: 'top-left', label: 'Top left' }, { id: 'top-right', label: 'Top right' },
  { id: 'left', label: 'Left side' }, { id: 'right', label: 'Right side' },
  { id: 'bottom-left', label: 'Bottom left' }, { id: 'bottom-right', label: 'Bottom right' },
];
const KEY = 'tpl.cardDock.v1';
const EVT = 'tpl-card-dock-change';
export const PHONE_MAX_WIDTH = 640;
export const SNAP_PX = 72;
const GAP = 14;

export const isPhoneWidth = () => typeof window !== 'undefined' && window.innerWidth <= PHONE_MAX_WIDTH;

export function loadPlacement(): CardPlacement {
  if (typeof window !== 'undefined' && window.__tplCardDock) return window.__tplCardDock;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const p = JSON.parse(raw); if (p && typeof p.dock === 'string') return p; }
  } catch { /* ignore */ }
  return { dock: isPhoneWidth() ? 'sheet' : 'auto' };
}
export function savePlacement(p: CardPlacement) {
  if (typeof window !== 'undefined') window.__tplCardDock = p;
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(EVT));
}
export function useCardPlacement(): [CardPlacement, (p: CardPlacement) => void] {
  const [p, setP] = useState<CardPlacement>(() => loadPlacement());
  useEffect(() => {
    const h = () => setP(loadPlacement());
    window.addEventListener(EVT, h);
    window.addEventListener('storage', h);
    return () => { window.removeEventListener(EVT, h); window.removeEventListener('storage', h); };
  }, []);
  return [p, savePlacement];
}

/** Usable area: excludes the left nav rail and the right-hand layer panel when they overlap the container. */
export function usableBox(container: HTMLElement | null, fallbackW: number, fallbackH: number): Box {
  const W = container?.clientWidth || fallbackW, H = container?.clientHeight || fallbackH;
  const box: Box = { left: 0, top: 0, right: W, bottom: H };
  if (!container) return box;
  const cr = container.getBoundingClientRect();
  const root = container.closest('.tpl-map-shell') || container.parentElement || document;
  const rail = root.querySelector('.tpl-left-rail, .left-rail') as HTMLElement | null;
  if (rail) { const r = rail.getBoundingClientRect(); if (r.width > 0 && r.right > cr.left) box.left = Math.max(box.left, r.right - cr.left); }
  // Full-height legend column sits left of the map. On a phone it is an overlay, so the bottom sheet keeps the full width.
  if (!isPhoneWidth()) {
    const legend = root.querySelector('.tpl-legend-sidebar:not(.is-collapsed)') as HTMLElement | null;
    if (legend) {
      const r = legend.getBoundingClientRect();
      if (r.width > 40 && r.height > cr.height * 0.45 && r.left < cr.left + W * 0.55) {
        box.left = Math.max(box.left, r.right - cr.left + 8);
      }
    }
  }
  root.querySelectorAll('.tpl-filter-panel').forEach(el => {
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.left < cr.right && r.right > cr.left + W / 2) box.right = Math.min(box.right, r.left - cr.left);
  });
  if (box.right - box.left < 200) { box.left = 0; box.right = W; }
  return box;
}

export function dockRect(dock: DockId, box: Box, w: number, h: number): Rect {
  const midY = Math.max(box.top + GAP, (box.top + box.bottom) / 2 - h / 2);
  const rightX = box.right - w - GAP;
  switch (dock) {
    case 'left': return { left: box.left + GAP, top: midY, width: w, height: h };
    case 'right': return { left: rightX, top: midY, width: w, height: h };
    case 'top-left': return { left: box.left + GAP, top: box.top + GAP, width: w, height: h };
    case 'top-right': return { left: rightX, top: box.top + GAP, width: w, height: h };
    case 'bottom-left': return { left: box.left + GAP, top: box.bottom - h - GAP, width: w, height: h };
    case 'bottom-right': return { left: rightX, top: box.bottom - h - GAP, width: w, height: h };
    default: return { left: box.left + GAP, top: midY, width: w, height: h };
  }
}

/** If the dropped card is within SNAP_PX of a usable-area edge, return the dock it should snap to. */
export function snapTarget(rect: Rect, box: Box): DockId | null {
  const dl = rect.left - box.left, dr = box.right - (rect.left + rect.width);
  const dt = rect.top - box.top, db = box.bottom - (rect.top + rect.height);
  const nearL = dl <= SNAP_PX, nearR = dr <= SNAP_PX, nearT = dt <= SNAP_PX, nearB = db <= SNAP_PX;
  if (nearT && nearL) return 'top-left';
  if (nearT && nearR) return 'top-right';
  if (nearB && nearL) return 'bottom-left';
  if (nearB && nearR) return 'bottom-right';
  if (nearL) return 'left';
  if (nearR) return 'right';
  if (nearT) return 'top-left';
  if (nearB) return 'bottom-left';
  return null;
}

export function clampRect(r: Rect, box: Box): Rect {
  const left = Math.min(Math.max(r.left, box.left + 4), Math.max(box.left + 4, box.right - r.width - 4));
  const top = Math.min(Math.max(r.top, box.top + 4), Math.max(box.top + 4, box.bottom - r.height - 4));
  return { ...r, left, top };
}

/** Rectangle (container px) currently covered by the pinned card, from the saved placement. */
export function pinnedCardRect(container: HTMLElement | null): Rect | null {
  const p = loadPlacement();
  const el = document.querySelector('.tpl-ogw-card.is-pinned') as HTMLElement | null;
  if (!container || !el) return null;
  const cr = container.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { left: r.left - cr.left, top: r.top - cr.top, width: r.width, height: r.height };
}

/** Extra fitBounds padding so traced routes stay clear of the pinned card and the side panels. */
export function routeFitPadding(map: any): { top: number; bottom: number; left: number; right: number } {
  const container: HTMLElement = map.getContainer();
  const W = container.clientWidth, H = container.clientHeight;
  const box = usableBox(container, W, H);
  const pad = { top: 70, bottom: 70, left: Math.max(80, box.left + 24), right: Math.max(Math.min(380, W * 0.35), W - box.right + 24) };
  const card = pinnedCardRect(container);
  const p = loadPlacement();
  if (!card || p.dock === 'auto') return pad;
  const m = 24;
  if (isPhoneWidth() || p.dock === 'sheet') { pad.bottom = Math.max(pad.bottom, H - card.top + m); return pad; }
  const cx = card.left + card.width / 2, cy = card.top + card.height / 2;
  const side = cx < W / 2 ? 'left' : 'right';
  if (p.dock === 'left' || p.dock === 'right') {
    if (side === 'left') pad.left = Math.max(pad.left, card.left + card.width + m); else pad.right = Math.max(pad.right, W - card.left + m);
    return pad;
  }
  // corner / free: pad the side, and top or bottom if the card is in that band
  if (side === 'left') pad.left = Math.max(pad.left, card.left + card.width + m); else pad.right = Math.max(pad.right, W - card.left + m);
  if (p.dock.startsWith('top')) pad.top = Math.max(pad.top, Math.min(card.top + card.height + m, H * 0.35));
  if (p.dock.startsWith('bottom')) pad.bottom = Math.max(pad.bottom, Math.min(H - card.top + m, H * 0.35));
  void cy;
  return pad;
}
