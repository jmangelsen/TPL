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

export type CityControls = {
  roads: boolean;
  buildings: boolean;
  labels: boolean;
  setRoads: (on: boolean) => void;
  setBuildings: (on: boolean) => void;
  setLabels: (on: boolean) => void;
};

interface MapContextMenuProps {
  mapRef: React.RefObject<MaplibreMap | null>;
  /** False until the map has loaded. The effect must re-run when this flips. */
  mapReady: boolean;
  layerVis: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  txBands: TxBandFilter;
  onToggleTxBand: (band: string) => void;
  /** Cesium owns these toggles. The MapLibre city scene is left alone when this is set. */
  cityControls?: CityControls;
}

export function MapContextMenu({ mapRef, mapReady, layerVis, onToggleLayer, txBands, onToggleTxBand, cityControls }: MapContextMenuProps) {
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
  const menuWidth = Math.min(480, window.innerWidth - 16);
  const menuHeight = Math.min(430, window.innerHeight - 16);
  const left = Math.max(8, Math.min(at.x, window.innerWidth - menuWidth - 8));
  const top = Math.max(8, Math.min(at.y, window.innerHeight - menuHeight - 8));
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
    if (cityControls) {
      cityControls.setRoads(true);
      cityControls.setLabels(true);
      cityControls.setBuildings(true);
    } else if (map && typeof (map as { getStyle?: () => unknown }).getStyle === 'function') {
      setCityRoads(map, true);
      setCityLabels(map, true);
      setCityBuildings(map, true);
    }
    setAt(null);
  };
  const map = mapRef.current;
  const roadsOn = cityControls ? cityControls.roads : city.roads;
  const buildingsOn = cityControls ? cityControls.buildings : city.buildings;
  const labelsOn = cityControls ? cityControls.labels : city.labels;
  const toggleRoads = () => {
    if (cityControls) cityControls.setRoads(!cityControls.roads);
    else if (map && typeof (map as { getStyle?: () => unknown }).getStyle === 'function') setCityRoads(map, !city.roads);
  };
  const toggleBuildings = () => {
    if (cityControls) cityControls.setBuildings(!cityControls.buildings);
    else if (map && typeof (map as { getStyle?: () => unknown }).getStyle === 'function') setCityBuildings(map, !city.buildings);
  };
  const toggleLabels = () => {
    if (cityControls) cityControls.setLabels(!cityControls.labels);
    else if (map && typeof (map as { getStyle?: () => unknown }).getStyle === 'function') setCityLabels(map, !city.labels);
  };

  return (
    <div className="tpl-context-menu" style={{ left, top, maxHeight: menuHeight, width: menuWidth }} role="menu" aria-label="Map filters">
      <div className="tpl-context-cols">
        <div>
          <div className="group">Layers</div>
          {row(layerVis.transmission, 'Power lines', '#22C7C9', () => onToggleLayer('transmission'))}
          {row(layerVis.plants, 'Power plants', '#A895F7', () => onToggleLayer('plants'))}
          {row(layerVis.substations, 'Substations', '#F4F7FA', () => onToggleLayer('substations'))}
          {row(layerVis.dataCenters, 'Data centers', '#7DF3FF', () => onToggleLayer('dataCenters'))}
          {row(layerVis.water, 'Rivers and lakes', '#3A8DB8', () => onToggleLayer('water'))}
          {row(roadsOn, 'Roads', '#8a7e72', toggleRoads)}
          {row(buildingsOn, 'Buildings', '#5c534c', toggleBuildings)}
          {row(labelsOn, 'Labels', '#d5dde6', toggleLabels)}
          {row(xray, XRAY_MODE_LABEL, '#2456F0', () => setXray(!xray))}
          {row(light.cityLights, 'City lights', '#f0c36a', () => setLighting({ cityLights: !light.cityLights }))}
        </div>
        <div>
          <div className="group">Voltage</div>
          {TX_BAND_DEFS.map((band) => row(!!txBands[band.id], band.label, band.color, () => onToggleTxBand(band.id)))}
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
          <button type="button" onClick={reset}>Reset filters</button>
        </div>
      </div>
    </div>
  );
}
