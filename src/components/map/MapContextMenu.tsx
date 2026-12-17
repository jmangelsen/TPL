import React, { useEffect, useState, useSyncExternalStore } from 'react';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../../lib/gridTheme';
import { bindContextMenu, menuTargets } from '../../lib/map/contextMenu';
import { setXray, subscribeXray, XRAY_MODE_LABEL, xrayOn } from '../../lib/map/xray';
import { cityFilters, setCityBuildings, setCityLabels, setCityRoads, subscribeCityFilters } from '../../lib/terrain/cityScene';
import { getLighting, setLighting, subscribeLighting } from '../../lib/terrain/lighting';
import type { LayerVisibility, TxBandFilter } from './InfrastructureMap';
import './mapContextMenu.css';

type Point = { x: number; y: number };

interface MapContextMenuProps {
  mapRef: React.RefObject<MaplibreMap | null>;
  /** False until the map has loaded. The effect must re-run when this flips. */
  mapReady: boolean;
  layerVis: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  txBands: TxBandFilter;
  onToggleTxBand: (band: string) => void;
}

export function MapContextMenu({ mapRef, mapReady, layerVis, onToggleLayer, txBands, onToggleTxBand }: MapContextMenuProps) {
  const [at, setAt] = useState<Point | null>(null);
  const xray = useSyncExternalStore(subscribeXray, xrayOn, () => false);
  const light = useSyncExternalStore(subscribeLighting, getLighting, getLighting);
  const city = useSyncExternalStore(subscribeCityFilters, cityFilters, cityFilters);

  useEffect(() => {
    const targets = menuTargets(mapReady, mapRef.current);
    if (!targets.length) return;
    const open = (point: Point) => setAt(point);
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
      if (node && (event.currentTarget as Node).contains?.(node)) return;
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
  const left = Math.min(at.x, window.innerWidth - 240);
  const top = Math.min(at.y, window.innerHeight - 280);
  const row = (on: boolean, label: string, swatch: string, click: () => void) => (
    <button type="button" className={on ? '' : 'is-off'} onClick={click} aria-pressed={on}>
      <span className="swatch" style={{ background: swatch }} />
      <span>{label}</span>
      <span className="mark">{on ? 'on' : 'off'}</span>
    </button>
  );
  const reset = () => {
    const map = mapRef.current;
    (Object.keys(layerVis) as (keyof LayerVisibility)[]).forEach((key) => {
      if (!layerVis[key]) onToggleLayer(key);
    });
    for (const band of TX_BAND_DEFS) {
      if (!txBands[band.id]) onToggleTxBand(band.id);
    }
    if (xray) setXray(false);
    if (!light.cityLights) setLighting({ cityLights: true });
    if (map) {
      setCityRoads(map, true);
      setCityLabels(map, true);
      setCityBuildings(map, true);
    }
    setAt(null);
  };
  const map = mapRef.current;

  return (
    <div className="tpl-context-menu" style={{ left, top }} role="menu" aria-label="Map filters">
      <div className="group">Layers</div>
      {row(layerVis.transmission, 'Power lines', '#22C7C9', () => onToggleLayer('transmission'))}
      {TX_BAND_DEFS.map((band) => row(!!txBands[band.id], band.label, band.color, () => onToggleTxBand(band.id)))}
      {row(layerVis.plants, 'Power plants', '#A895F7', () => onToggleLayer('plants'))}
      {row(layerVis.substations, 'Substations', '#F4F7FA', () => onToggleLayer('substations'))}
      {row(layerVis.dataCenters, 'Data centers', '#7DF3FF', () => onToggleLayer('dataCenters'))}
      {row(layerVis.water, 'Rivers and lakes', '#3A8DB8', () => onToggleLayer('water'))}
      {row(city.roads, 'Roads', '#8a7e72', () => map && setCityRoads(map, !city.roads))}
      {row(city.buildings, 'Buildings', '#5c534c', () => map && setCityBuildings(map, !city.buildings))}
      {row(city.labels, 'Labels', '#d5dde6', () => map && setCityLabels(map, !city.labels))}
      {row(xray, XRAY_MODE_LABEL, '#2456F0', () => setXray(!xray))}
      {row(light.cityLights, 'City lights', '#f0c36a', () => setLighting({ cityLights: !light.cityLights }))}
      <hr />
      <div className="group">Lighting</div>
      {(['day', 'dusk', 'night', 'now'] as const).map((preset) => (
        <button
          type="button"
          key={preset}
          className={light.preset === preset ? '' : 'is-off'}
          onClick={() => setLighting({ preset })}
        >
          <span>{preset === 'now' ? 'Now' : preset[0].toUpperCase() + preset.slice(1)}</span>
        </button>
      ))}
      <hr />
      <button type="button" onClick={reset}>Reset filters</button>
    </div>
  );
}
