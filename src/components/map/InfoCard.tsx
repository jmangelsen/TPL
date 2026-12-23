import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, GripVertical, LayoutGrid, Check } from 'lucide-react';
import {
  DOCK_OPTIONS, clampRect, dockRect, isPhoneWidth, snapTarget, usableBox,
  useCardPlacement, type Box, type DockId, type Rect,
} from '../../lib/cardDock';
import { TplMark } from './TplMark';

/**
 * Click-to-inspect card. Square brass header, feature color as a swatch, then the
 * headline, fuel or voltage tag, label/value rows, source badges, and nearby lists.
 * Values with no source render as "—".
 */
export type InspectedKind = 'plant' | 'dataCenter' | 'substation' | 'transmission' | 'water' | 'watershed' | 'outage' | 'alert' | 'wildfire' | 'psps' | 'drought' | 'balancingAuthority' | 'ecology';

export interface CardRow { label: string; value: string | null | undefined; hint?: string; muteUnknown?: boolean }
export interface CardListItem { name: string; value?: string; dot?: string; sub?: string; onClick?: () => void }
export interface CardSection { title: string; rows?: CardRow[]; items?: CardListItem[]; more?: number; note?: string }

export interface InspectedFeature {
  kind: InspectedKind; id: string; title: string; subtitle?: string;
  metrics: { label: string; value: string; emphasize?: boolean }[];
  lngLat: [number, number]; screenPoint?: { x: number; y: number }; pinned?: boolean;
  properties?: any;
  // OGW-style fields
  accent?: string;
  headline?: string;
  tag?: { label: string; color: string };
  rows?: CardRow[];
  badges?: { label: string; href?: string }[];
  explainer?: string;
  sections?: CardSection[];
}

interface InfoCardProps {
  inspected: InspectedFeature; mapWidth: number; mapHeight: number; onClose: () => void;
  children?: React.ReactNode;
}

const KIND_LABEL: Record<InspectedKind, string> = {
  plant: 'Power plant', dataCenter: 'Data center', substation: 'Substation', transmission: 'Transmission line', water: 'Water body', watershed: 'Watershed',
  outage: 'Outage', alert: 'Weather alert', wildfire: 'Wildfire perimeter', psps: 'Public safety shutoff', drought: 'Drought', balancingAuthority: 'Balancing authority',
  ecology: 'Ecology',
};
export const DASH = '—';
const show = (v: any) => (v === null || v === undefined || String(v).trim() === '' ? DASH : String(v));

function rowIsEmpty(value: string | null | undefined): boolean {
  const text = show(value).trim().toLowerCase();
  return text === DASH.toLowerCase() || text === 'unknown' || text === 'unavailable' || text === 'null' || text === 'no data' || text === 'n/a' || text === '';
}

function RowValue({ row }: { row: CardRow }) {
  const text = show(row.value);
  const missing = text === DASH || text === 'Unknown';
  const style = { whiteSpace: 'pre-line' as const };
  if (!row.muteUnknown || missing) {
    return <span className={'tpl-ogw-value' + (missing ? ' is-missing' : '')} style={style}>{text}</span>;
  }
  const parts = text.split(/(Unknown)/g);
  return (
    <span className="tpl-ogw-value" style={style}>
      {parts.map((part, i) => part === 'Unknown'
        ? <span key={i} className="is-missing" style={{ color: '#475569' }}>{part}</span>
        : <span key={i}>{part}</span>)}
    </span>
  );
}

export function InfoCard({ inspected, mapWidth, mapHeight, onClose, children }: InfoCardProps) {
  const CARD_W = 300, OFFSET = 18;
  const MAX_H = Math.max(240, Math.min(660, mapHeight - 32));
  const sx = inspected.screenPoint?.x ?? 0, sy = inspected.screenPoint?.y ?? 0;
  const rawRows: CardRow[] = inspected.rows ?? inspected.metrics.map(m => ({ label: m.label, value: m.value }));
  const balancing = inspected.kind === 'balancingAuthority';
  const rows: CardRow[] = rawRows.filter((row) => !rowIsEmpty(row.value));
  const sections = (inspected.sections || []).map((section) => ({
    ...section,
    rows: (section.rows || []).filter((row) => !rowIsEmpty(row.value)),
  })).filter((section) => (section.rows?.length || 0) + (section.items?.length || 0) > 0 || section.note);
  const estimatedH = 120 + rows.length * 22 + (inspected.explainer ? 90 : 0)
    + (inspected.sections || []).reduce((a, s) => a + 28 + ((s.rows?.length || 0) + (s.items?.length || 0)) * 30, 0)
    + (children ? 220 : 0);
  const cardH = Math.min(estimatedH, MAX_H);
  // Original "auto" position: next to the clicked feature (unchanged for hover cards and the 'auto' pin)
  let left = sx + OFFSET, top = sy - cardH / 2;
  if (left + CARD_W > mapWidth - 16) left = sx - CARD_W - OFFSET;
  if (top + cardH > mapHeight - 16) top = mapHeight - cardH - 16;
  if (top < 16) top = 16;

  const rootRef = React.useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useCardPlacement();
  const [phone, setPhone] = useState(() => isPhoneWidth());
  const [size, setSize] = useState({ w: CARD_W, h: cardH });
  const [box, setBox] = useState<Box>({ left: 0, top: 0, right: mapWidth, bottom: mapHeight });
  const [drag, setDrag] = useState<Rect | null>(null);
  const [snapHint, setSnapHint] = useState<DockId | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const dragInfo = useRef<{ px: number; py: number; start: Rect; moved: boolean } | null>(null);
  const dragRect = useRef<Rect | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => { dragCleanup.current?.(); }, []);  // latest dragged rect (state is async; pointer-up reads this)
  if (left < box.left + 12) left = box.left + 12;
  if (left + CARD_W > box.right - 12) left = Math.max(box.left + 12, box.right - CARD_W - 12);

  const pinned = !!inspected.pinned;
  // Phones: a pinned card is always a bottom sheet unless the user picked something else explicitly
  const dock: DockId = !pinned ? 'auto' : (phone && (placement.dock === 'auto' || placement.dock === 'sheet') ? 'sheet' : placement.dock);
  const sheetOpen = pinned && dock === 'sheet';
  const wasSheet = useRef(false);
  useEffect(() => {
    if (sheetOpen && !wasSheet.current) window.dispatchEvent(new CustomEvent('tpl-card-sheet-open'));
    wasSheet.current = sheetOpen;
    if (!sheetOpen) return;
    const onLegend = () => onClose();
    window.addEventListener('tpl-legend-sheet-open', onLegend);
    return () => window.removeEventListener('tpl-legend-sheet-open', onLegend);
  }, [sheetOpen, onClose]);

  useLayoutEffect(() => {
    const el = rootRef.current; if (!el) return;
    const measure = () => {
      const container = el.offsetParent as HTMLElement | null;
      setBox(usableBox(container, mapWidth, mapHeight));
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
      setPhone(isPhoneWidth());
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [mapWidth, mapHeight, inspected.id, inspected.kind]);

  let pos: Rect = { left, top, width: CARD_W, height: cardH };
  const margin = 12;
  const cardWidth = phone && pinned ? Math.min(CARD_W, Math.max(220, box.right - box.left - margin * 2)) : CARD_W;
  if (pos.left + cardWidth > box.right - margin) pos.left = Math.max(box.left + margin, box.right - margin - cardWidth);
  if (pos.left < box.left + margin) pos.left = box.left + margin;
  const knownH = size.h > 80 ? size.h : cardH;
  if (pos.top + knownH > box.bottom - margin) pos.top = Math.max(margin, box.bottom - margin - Math.min(knownH, box.bottom - margin * 2));
  if (pos.top < margin) pos.top = margin;
  let sheetStyle: React.CSSProperties = {};
  if (pinned && dock === 'sheet') {
    if (drag) { const H = box.bottom; sheetStyle = { left: box.left, right: 0, bottom: 0, top: 'auto', width: 'auto', height: drag.height, maxHeight: drag.height, overflow: 'hidden', display: 'flex', flexDirection: 'column' }; void H; }
    else {
    const H = box.bottom;
    const h = Math.min(Math.max(placement.sheetH ?? Math.round(H * 0.62), 140), Math.round(H * 0.88));
    sheetStyle = { left: box.left, right: 0, bottom: 0, top: 'auto', width: 'auto', height: h, maxHeight: h, overflow: 'hidden', display: 'flex', flexDirection: 'column' };
    }
  } else if (pinned && dock === 'free' && placement.x != null && placement.y != null) {
    pos = clampRect({ left: placement.x, top: placement.y, width: size.w, height: size.h }, box);
  } else if (pinned && dock !== 'auto') {
    pos = dockRect(dock, box, size.w, size.h);
  }
  if (drag) pos = drag;
  const fittedMax = Math.max(168, Math.min(MAX_H, box.bottom - pos.top - margin));

  const style: React.CSSProperties = (pinned && dock === 'sheet')
    ? sheetStyle
    : { left: pos.left, top: pos.top, width: cardWidth, maxHeight: fittedMax, overflow: 'hidden', display: 'flex', flexDirection: 'column' };

  // ---- drag by header (mouse + touch via pointer events) ----
  const onHeaderPointerDown = (e: React.PointerEvent) => {
    if (!pinned || e.button > 0) return;
    const t = e.target as HTMLElement;
    if (t.closest('button, a, input, .tpl-dock-menu')) return;
    const el = rootRef.current; if (!el) return;
    const container = el.offsetParent as HTMLElement | null;
    const cr = container ? container.getBoundingClientRect() : { left: 0, top: 0 };
    const r = el.getBoundingClientRect();
    const d = { px: e.clientX, py: e.clientY, start: { left: r.left - cr.left, top: r.top - cr.top, width: r.width, height: r.height }, moved: false };
    dragInfo.current = d;
    const sheet = dock === 'sheet';
    e.preventDefault();
    // Window-level listeners: robust for mouse, touch and pen even if pointer capture is lost when React re-renders.
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - d.px, dy = ev.clientY - d.py;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      if (sheet) {
        const H = box.bottom;
        const h = Math.min(Math.max(d.start.height - dy, 120), Math.round(H * 0.88));
        const live = { left: 0, top: H - h, width: d.start.width, height: h };
        dragRect.current = live; setDrag(live);
        return;
      }
      const next = clampRect({ ...d.start, left: d.start.left + dx, top: d.start.top + dy }, box);
      dragRect.current = next; setDrag(next);
      setSnapHint(phone ? null : snapTarget(next, box));
    };
    const up = () => {
      cleanup();
      dragInfo.current = null;
      if (!d.moved) { dragRect.current = null; setDrag(null); setSnapHint(null); return; }
      const cur = dragRect.current;
      dragRect.current = null; setDrag(null); setSnapHint(null);
      if (!cur) return;
      if (sheet) { setPlacement({ dock: 'sheet', sheetH: Math.round(cur.height) }); return; }
      const snap = phone ? null : snapTarget(cur, box);
      if (snap) setPlacement({ dock: snap });
      else setPlacement({ dock: 'free', x: Math.round(cur.left), y: Math.round(cur.top) });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      dragCleanup.current = null;
    };
    dragCleanup.current?.();
    dragCleanup.current = cleanup;
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };
  const chooseDock = (id: DockId) => { setMenuOpen(false); setDrag(null); setPlacement(id === 'sheet' ? { dock: 'sheet', sheetH: placement.sheetH } : { dock: id }); };

  // snap preview outline
  const hintRect = snapHint && drag ? dockRect(snapHint, box, size.w, size.h) : null;

  const accent = inspected.accent || '#22C7C9';

  return (
    <>
    {hintRect && <div className="tpl-dock-hint" style={{ left: hintRect.left, top: hintRect.top, width: hintRect.width, height: hintRect.height }} />}
    {pinned && inspected.kind === 'transmission' && inspected.screenPoint && dock !== 'sheet' && (() => {
      const ax = inspected.screenPoint.x;
      const ay = inspected.screenPoint.y;
      const cx = pos.left + (drag?.width ?? size.w) / 2;
      const cy = pos.top + (drag?.height ?? size.h) / 2;
      const edgeX = ax < pos.left ? pos.left : ax > pos.left + size.w ? pos.left + size.w : cx;
      const edgeY = ay < pos.top ? pos.top : ay > pos.top + size.h ? pos.top + size.h : cy;
      return (
        <svg className="tpl-card-tether" aria-hidden="true">
          <line x1={ax} y1={ay} x2={edgeX} y2={edgeY} stroke="rgba(196,180,154,0.9)" strokeWidth="1.25" />
          <circle cx={ax} cy={ay} r="3.5" fill="#c4b49a" />
        </svg>
      );
    })()}
    <div ref={rootRef} className={'tpl-ic-root tpl-ogw-card' + (pinned ? ' is-pinned' : '') + (dock === 'sheet' ? ' is-sheet' : '') + (drag ? ' is-dragging' : '')}
         data-dock={dock} style={style}
         onMouseDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      {pinned && (
        <div className={'tpl-card-handle' + (dock === 'sheet' ? ' is-sheet' : '')}
             title={dock === 'sheet' ? undefined : 'Drag to move. Drop near an edge to snap.'}
             onPointerDown={onHeaderPointerDown}>
          {dock === 'sheet' ? <span className="tpl-sheet-grip" /> : <GripVertical size={12} />}
          <div className="tpl-dock-ctl">
            <button type="button" className="tpl-dock-btn" aria-label="Pin position" title="Pin position" onClick={() => setMenuOpen(o => !o)}><LayoutGrid size={12} /></button>
            {menuOpen && (
              <div className="tpl-dock-menu" onPointerDown={e => e.stopPropagation()}>
                <div className="tpl-dock-menu-title">Pin position</div>
                <div className="tpl-dock-grid">
                  {DOCK_OPTIONS.map(o => (
                    <button type="button" key={o.id} className={'tpl-dock-cell' + (dock === o.id ? ' on' : '')} data-pos={o.id} title={o.label} aria-label={o.label}
                      onClick={() => chooseDock(o.id)}><span /></button>
                  ))}
                </div>
                <button type="button" className="tpl-dock-row" onClick={() => chooseDock('auto')}>{dock === 'auto' && <Check size={11} />}Next to clicked feature</button>
                {phone && <button type="button" className="tpl-dock-row" onClick={() => chooseDock('sheet')}>{dock === 'sheet' && <Check size={11} />}Bottom sheet</button>}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="tpl-ic-content-scroll">
        <div className="tpl-ogw-head">
          <TplMark />
          <div className="tpl-ogw-kind"><i className="tpl-kind-swatch" style={{ background: accent }} />{KIND_LABEL[inspected.kind]}{inspected.pinned ? '' : ' · hover'}</div>
          <div className="tpl-ogw-title">{inspected.title}</div>
          {inspected.headline && <div className="tpl-ogw-headline">{inspected.headline}</div>}
          {inspected.tag && (
            <div className="tpl-ogw-tag"><span className="tpl-ogw-dot" style={{ background: inspected.tag.color }} />{inspected.tag.label}</div>
          )}
          {balancing && rows.length === 0 && (!sections || sections.length === 0) && (
            <div className="tpl-ogw-note">No live data for this authority</div>
          )}
          {rows.length > 0 && (
            <div className="tpl-ogw-rows">
              {rows.map((r, i) => (
                <div className="tpl-ogw-row" key={r.label + i} title={r.hint || ''} style={String(r.value || '').includes('\n') ? { alignItems: 'flex-start' } : undefined}>
                  <span className="tpl-ogw-label">{r.label}</span>
                  <RowValue row={r} />
                </div>
              ))}
            </div>
          )}
          {inspected.badges && inspected.badges.length > 0 && (
            <div className="tpl-ogw-badges">
              {inspected.badges.map(b => b.href
                ? <a key={b.label} className="tpl-ogw-badge" href={b.href} target="_blank" rel="noreferrer"><span>▸</span>{b.label}</a>
                : <span key={b.label} className="tpl-ogw-badge"><span>▸</span>{b.label}</span>)}
            </div>
          )}
        </div>
        {children}
        {(sections || []).map(s => (
          <div className="tpl-ogw-section" key={s.title}>
            <div className="tpl-ogw-section-title">{s.title}</div>
            {s.rows?.map((r, i) => (
              <div className="tpl-ogw-row" key={r.label + i} title={r.hint || ''} style={String(r.value || '').includes('\n') ? { alignItems: 'flex-start' } : undefined}>
                <span className="tpl-ogw-label">{r.label}</span>
                <RowValue row={r} />
              </div>
            ))}
            {s.items?.map((it, i) => (
              <div className={'tpl-ogw-item' + (it.onClick ? ' is-link' : '')} key={it.name + i} onClick={it.onClick}>
                <div className="tpl-ogw-item-top"><span className="tpl-ogw-item-name">{it.name}</span>{it.value && <span className="tpl-ogw-item-val">{it.value}</span>}</div>
                {(it.sub || it.dot) && <div className="tpl-ogw-item-sub">{it.dot && <span className="tpl-ogw-dot" style={{ background: it.dot }} />}{it.sub}</div>}
              </div>
            ))}
            {!!s.more && s.more > 0 && <div className="tpl-ogw-more">+{s.more} more</div>}
            {s.note && <div className="tpl-ogw-note">{s.note}</div>}
          </div>
        ))}
        {inspected.explainer && <div className="tpl-ogw-explainer">{inspected.explainer}</div>}
      </div>
      <button className="tpl-ic-close" onClick={onClose} aria-label="Close"><X size={12} /></button>
    </div>
  );
    </>
  );
}
