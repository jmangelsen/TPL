import React, { useEffect, useState } from 'react';
import type { PollutionLoadStatus } from './mountPollution';
import { ECHO_POINT_COLOR, NO_DATA_COLOR, SHARE_STOPS } from './pollutionStyle';

export interface PollutionToggles {
  showImpaired: boolean;
  showViolations: boolean;
  shadeDraftIndex: boolean;
}

interface Manifest {
  generated_at?: string;
  disclaimer?: string;
  draft_index?: { label?: string; formula?: string };
  sources?: { id: string; name: string; vintage?: string | null; license?: string; url?: string }[];
}

function vintageOf(manifest: Manifest | null, id: string): string {
  const src = manifest?.sources?.find((s) => s.id === id);
  if (!src?.vintage) return 'vintage on the snapshot manifest';
  return String(src.vintage);
}

export function PollutionPanel({
  toggles,
  onChange,
  loadStatus,
}: {
  toggles: PollutionToggles;
  onChange: (next: PollutionToggles) => void;
  loadStatus?: PollutionLoadStatus;
}) {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch('/data/water/pollution/manifest.json')
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((m) => { if (!cancelled) setManifest(m); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const generated = manifest?.generated_at ? manifest.generated_at.slice(0, 10) : null;
  const stops = SHARE_STOPS;

  return (
    <div className="border border-[#333] bg-[#111]">
      <div className="bg-[#1A1A1A] p-3 text-[10px] font-bold uppercase tracking-[0.2em] text-[#888]">
        Group: Watershed pollution
      </div>
      <div className="p-4 space-y-4">
        <label className="flex items-center justify-between cursor-pointer gap-3">
          <span className="flex flex-col">
            <span className="text-xs font-bold uppercase tracking-wider text-white">Impaired waters</span>
            <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">ATTAINS · by HUC8 · not live</span>
          </span>
          <input
            type="checkbox"
            checked={toggles.showImpaired}
            onChange={(e) => onChange({ ...toggles, showImpaired: e.target.checked })}
            className="accent-[#3ecfb8]"
          />
        </label>

        <label className="flex items-center justify-between cursor-pointer gap-3">
          <span className="flex flex-col">
            <span className="text-xs font-bold uppercase tracking-wider text-white">ECHO violations</span>
            <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">NPDES · current flag on the extract</span>
          </span>
          <input
            type="checkbox"
            checked={toggles.showViolations}
            onChange={(e) => onChange({ ...toggles, showViolations: e.target.checked })}
            className="accent-[#F2B134]"
          />
        </label>

        <label className="flex items-center justify-between cursor-pointer gap-3">
          <span className="flex flex-col">
            <span className="text-xs font-bold uppercase tracking-wider text-white">Shade by draft index</span>
            <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">TPL draft index, weights pending review</span>
          </span>
          <input
            type="checkbox"
            checked={toggles.shadeDraftIndex}
            onChange={(e) => onChange({ ...toggles, shadeDraftIndex: e.target.checked })}
            className="accent-[#3ecfb8]"
            disabled={!toggles.showImpaired}
          />
        </label>

        <div className="space-y-2 pt-2 border-t border-[#333]">
          <div className="text-[9px] font-bold uppercase tracking-widest text-[#888]">
            {toggles.shadeDraftIndex ? 'Draft index (0–100 scale of the 0–1 formula)' : 'Share of assessed records impaired'}
          </div>
          <div className="flex items-center gap-3">
            <div className="w-3 h-3" style={{ backgroundColor: NO_DATA_COLOR }} />
            <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">
              {toggles.shadeDraftIndex ? 'Index not computed' : 'No assessment records'}
            </span>
          </div>
          {stops.map((s) => (
            <div className="flex items-center gap-3" key={s.at}>
              <div className="w-3 h-3" style={{ backgroundColor: s.color }} />
              <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">{s.label}</span>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 rounded-full" style={{ backgroundColor: ECHO_POINT_COLOR }} />
            <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">ECHO current violation</span>
          </div>
        </div>

        <div className="text-[9px] text-[#9a9a9a] leading-relaxed pt-2 border-t border-[#333] space-y-1">
          <p>Watershed polygons and violation points load the first time each toggle is turned on. They are not requested with the page, and they are not a live feed.</p>
          {loadStatus?.watersheds === 'loading' && <p>Loading watershed snapshot…</p>}
          {loadStatus?.violations === 'loading' && <p>Loading ECHO violation points…</p>}
          {loadStatus?.watersheds === 'error' && <p>Watershed snapshot did not load. Turn the layer off and on to retry.</p>}
          {loadStatus?.violations === 'error' && <p>ECHO points did not load. Turn the layer off and on to retry.</p>}
          <p>ATTAINS vintage: {vintageOf(manifest, 'attains')}{generated ? ` · snapshot ${generated}` : ''}</p>
          <p>ECHO vintage: {vintageOf(manifest, 'echo')}</p>
          <p>WQP: {vintageOf(manifest, 'wqp')}</p>
          <p>Boundaries: USGS WBD HUC8, generalized. {vintageOf(manifest, 'wbd')}</p>
          <p>{manifest?.disclaimer || 'Public EPA and USGS snapshot. Not a live feed. Not a health or legal determination.'}</p>
          <p>{manifest?.draft_index?.label || 'TPL draft index, weights pending review'}. {manifest?.draft_index?.formula}</p>
          {failed && <p>Snapshot manifest did not load.</p>}
        </div>
      </div>
    </div>
  );
}
