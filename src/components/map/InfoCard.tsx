import React from 'react';
import { X } from 'lucide-react';

/**
 * Click-to-inspect card, laid out like OpenGridWorks' map cards (our own implementation):
 * accent bar + title, big headline (kV / MW), fuel tag, label/value rows, source badges,
 * a short explainer box, and an optional "nearby" list. Values with no source render as "—".
 */
export type InspectedKind = 'plant' | 'dataCenter' | 'substation' | 'transmission' | 'water';

export interface CardRow { label: string; value: string | null | undefined; hint?: string }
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
  plant: 'Power plant', dataCenter: 'Data center', substation: 'Substation', transmission: 'Transmission line', water: 'Water body',
};
export const DASH = '—';
const show = (v: any) => (v === null || v === undefined || String(v).trim() === '' ? DASH : String(v));

export function InfoCard({ inspected, mapWidth, mapHeight, onClose, children }: InfoCardProps) {
  const CARD_W = 300, OFFSET = 18;
  const MAX_H = Math.max(240, Math.min(660, mapHeight - 32));
  const sx = inspected.screenPoint?.x ?? 0, sy = inspected.screenPoint?.y ?? 0;
  const rows: CardRow[] = inspected.rows ?? inspected.metrics.map(m => ({ label: m.label, value: m.value }));
  const estimatedH = 120 + rows.length * 22 + (inspected.explainer ? 90 : 0)
    + (inspected.sections || []).reduce((a, s) => a + 28 + ((s.rows?.length || 0) + (s.items?.length || 0)) * 30, 0)
    + (children ? 220 : 0);
  const cardH = Math.min(estimatedH, MAX_H);
  let left = sx + OFFSET, top = sy - cardH / 2;
  if (left + CARD_W > mapWidth - 16) left = sx - CARD_W - OFFSET;
  if (top + cardH > mapHeight - 16) top = mapHeight - cardH - 16;
  if (top < 16) top = 16;
  if (left < 16) left = 16;
  const accent = inspected.accent || '#22C7C9';

  return (
    <div className="tpl-ic-root tpl-ogw-card" style={{ left, top, width: CARD_W, maxHeight: MAX_H }}
         onMouseDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      <div className="tpl-ic-content-scroll">
        <div className="tpl-ogw-head" style={{ borderLeftColor: accent }}>
          <div className="tpl-ogw-kind">{KIND_LABEL[inspected.kind]}{inspected.pinned ? '' : ' · hover'}</div>
          <div className="tpl-ogw-title">{inspected.title}</div>
          {inspected.headline && <div className="tpl-ogw-headline">{inspected.headline}</div>}
          {inspected.tag && (
            <div className="tpl-ogw-tag"><span className="tpl-ogw-dot" style={{ background: inspected.tag.color }} />{inspected.tag.label}</div>
          )}
          {rows.length > 0 && (
            <div className="tpl-ogw-rows">
              {rows.map((r, i) => (
                <div className="tpl-ogw-row" key={r.label + i} title={r.hint || ''}>
                  <span className="tpl-ogw-label">{r.label}</span>
                  <span className={'tpl-ogw-value' + (show(r.value) === DASH ? ' is-missing' : '')}>{show(r.value)}</span>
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
        {(inspected.sections || []).map(s => (
          <div className="tpl-ogw-section" key={s.title}>
            <div className="tpl-ogw-section-title">{s.title}</div>
            {s.rows?.map((r, i) => (
              <div className="tpl-ogw-row" key={r.label + i} title={r.hint || ''}>
                <span className="tpl-ogw-label">{r.label}</span>
                <span className={'tpl-ogw-value' + (show(r.value) === DASH ? ' is-missing' : '')}>{show(r.value)}</span>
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
}
