import React, { useEffect, useState, useSyncExternalStore } from 'react';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { bindContextMenu, menuOrigin, menuTargets } from '../../lib/map/contextMenu';
import { daylightOpen, getLighting, setLighting, subscribeLighting } from '../../lib/terrain/lighting';
import {
  getVisualFilters,
  noteContextMenuOpened,
  setVisualFilters,
  subscribeVisualFilters,
  type VisualFilters,
} from '../../lib/map/visualFilters';
import './mapContextMenu.css';

type Point = { x: number; y: number };

interface MapContextMenuProps {
  mapRef: React.RefObject<MaplibreMap | null>;
  mapReady: boolean;
}

const SLIDERS: { key: keyof VisualFilters; label: string; min: number; max: number; step: number }[] = [
  { key: 'glow', label: 'Light glow', min: 0.4, max: 1.6, step: 0.05 },
  { key: 'labelScale', label: 'Label size', min: 0.7, max: 1.6, step: 0.05 },
  { key: 'labelDensity', label: 'Label density', min: 0.5, max: 1.6, step: 0.05 },
  { key: 'terrainShade', label: 'Terrain shading', min: 0.4, max: 1.6, step: 0.05 },
  { key: 'buildingShade', label: 'Building shading', min: 0.5, max: 1.5, step: 0.05 },
  { key: 'atmosphere', label: 'Atmosphere', min: 0.2, max: 1.6, step: 0.05 },
  { key: 'contrast', label: 'Contrast', min: 0.85, max: 1.35, step: 0.02 },
];

export function MapContextMenu({ mapRef, mapReady }: MapContextMenuProps) {
  const [at, setAt] = useState<Point | null>(null);
  const light = useSyncExternalStore(subscribeLighting, getLighting, getLighting);
  const filters = useSyncExternalStore(subscribeVisualFilters, getVisualFilters, getVisualFilters);
  const dayOk = useSyncExternalStore(subscribeLighting, daylightOpen, () => false);

  useEffect(() => {
    const targets = menuTargets(mapReady, mapRef.current);
    if (!targets.length) return;
    const open = (point: Point) => {
      noteContextMenuOpened();
      setAt(point);
    };
    const stops = targets.map((target) => bindContextMenu(target, open));
    return () => {
      for (const stop of stops) stop?.();
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    const onPointer = (event: PointerEvent) => {
      const node = event.target as Node | null;
      const menu = document.querySelector('.tpl-context-menu');
      if (menu && node && menu.contains(node)) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [at]);

  if (!at) return null;
  const phone = window.innerWidth <= 767;
  const place = menuOrigin(at, {
    width: window.innerWidth,
    height: window.innerHeight - (phone ? 72 : 0),
  });
  return (
    <div
      className="tpl-context-menu"
      style={{ left: place.left, top: place.top, width: place.width, maxHeight: place.maxHeight }}
      role="menu"
      aria-label="Visual filters"
    >
      <p className="tpl-context-title">View</p>
      {SLIDERS.map((slider) => (
        <label key={slider.key} className="tpl-context-slider">
          <span>{slider.label}</span>
          <span>{filters[slider.key].toFixed(2)}</span>
          <input
            type="range"
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={filters[slider.key]}
            aria-label={slider.label}
            onChange={(event) => setVisualFilters({ [slider.key]: Number(event.target.value) })}
          />
        </label>
      ))}
      <hr />
      <div className="tpl-context-row" role="group" aria-label="Time of day">
        {(['night', 'dusk', 'day'] as const).map((preset) => {
          const blocked = preset !== 'night' && !dayOk;
          return (
            <button
              key={preset}
              type="button"
              disabled={blocked}
              aria-pressed={light.preset === preset}
              onClick={() => setLighting({ preset })}
            >
              {preset[0].toUpperCase() + preset.slice(1)}
            </button>
          );
        })}
      </div>
      <p className="tpl-context-note">
        {dayOk
          ? 'Night stays on until you choose day. Data layers stay in the left panel.'
          : 'Day and dusk need more than 150 square miles of ground in view.'}
      </p>
    </div>
  );
}
