/**
 * Draws X-Ray when the toggle is on, and puts the ground tint back when it is off.
 * Buried paths use the published vertices. A missing terrain sample is skipped.
 */

import { useEffect } from 'react';
import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import type { Map as MapLibreMap } from 'maplibre-gl';
import gas from '../../data/xray/eia-gas-front-range.json';
import { isCameraMoving } from './cameraMotion';
import { PLANNING_NOTE } from './labels';
import {
  XRAY_DEPTH_M,
  XRAY_GAS_DASH_M,
  XRAY_GAS_GAP_M,
  XRAY_GAS_HEX,
  XRAY_PLANT_HEX,
  XRAY_POWER_DASH_M,
  XRAY_POWER_GAP_M,
  XRAY_POWER_HEX,
  belowSurface,
  dashSegments,
  isBuriedPower,
  isGasTransmission,
  isWaterPlant,
  xrayOn,
  subscribeXray,
} from './xray';
import { setXrayDeckLayers } from './xrayBridge';
import type { PlaceExtract } from '../places/localExtract';
import { sampleSeatingTerrain, subscribeTerrainRevision, terrainRevision } from '../terrain/drawnElevation';
import { HYPSO_LAYER_ID } from '../terrain/rangeRelief';

type MapRef = { current: MapLibreMap | null };

const GROUND_OPACITY = 0.34;

function loadPlace(): Promise<PlaceExtract> {
  return import('../../data/places/longmont.json').then((mod) => mod.default as unknown as PlaceExtract);
}

type GasFeature = {
  properties?: { typepipe?: string | null; operator?: string | null };
  geometry?: { type?: string; coordinates?: number[][] };
};

function rgba(hex: string, alpha: number): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

function seat(
  map: MapLibreMap,
  line: [number, number][],
  lift: number,
): [number, number, number][] | null {
  const exaggeration = map.getTerrain()?.exaggeration ?? 1;
  const out: [number, number, number][] = [];
  for (const [lng, lat] of line) {
    const ground = sampleSeatingTerrain(map, lng, lat);
    if (ground == null) return null;
    out.push([lng, lat, ground + lift * (exaggeration > 0 ? exaggeration : 1)]);
  }
  return out.length >= 2 ? out : null;
}

type Drawn = { path: [number, number, number][]; color: [number, number, number, number]; width: number };
type Note = { position: [number, number, number]; text: string };
type Ring = { ring: [number, number, number][] };

/** One pass over the public sources. Empty while the toggle is off. */
export function buildXrayLayers(map: MapLibreMap, place: PlaceExtract): Layer[] {
  if (!xrayOn()) return [];
  const buried: Drawn[] = [];
  const notes: Note[] = [];
  const plants: Ring[] = [];
  const powerColor = rgba(XRAY_POWER_HEX, 230);
  const gasColor = rgba(XRAY_GAS_HEX, 230);
  for (const way of place.powerWays) {
    if (!isBuriedPower(way)) continue;
    let labeled = false;
    for (const piece of dashSegments(way.geom, XRAY_POWER_DASH_M, XRAY_POWER_GAP_M)) {
      const path = seat(map, piece, -XRAY_DEPTH_M);
      if (!path) continue;
      buried.push({ path, color: powerColor, width: 2.4 });
      if (!labeled) {
        labeled = true;
        notes.push({ position: [path[0][0], path[0][1], path[0][2] + 18], text: PLANNING_NOTE });
      }
    }
  }
  for (const feature of (gas as { features: GasFeature[] }).features) {
    if (!isGasTransmission(feature.properties)) continue;
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const line = coords.map((pair) => [pair[0], pair[1]] as [number, number]);
    let labeled = false;
    for (const piece of dashSegments(line, XRAY_GAS_DASH_M, XRAY_GAS_GAP_M)) {
      const path = seat(map, piece, -XRAY_DEPTH_M);
      if (!path) continue;
      buried.push({ path, color: gasColor, width: 3.2 });
      if (!labeled) {
        labeled = true;
        notes.push({ position: [path[0][0], path[0][1], path[0][2] + 18], text: PLANNING_NOTE });
      }
    }
  }
  for (const site of place.utilities) {
    if (!isWaterPlant(site) || site.geom.length < 3) continue;
    const ring = seat(map, site.geom, 1.5);
    if (!ring) continue;
    plants.push({ ring });
  }
  return [
    new PathLayer<Drawn>({
      id: 'tpl-xray-buried',
      data: buried,
      pickable: false,
      widthUnits: 'meters',
      widthMaxPixels: 4,
      getPath: (row) => row.path,
      getColor: (row) => row.color,
      getWidth: (row) => row.width,
      parameters: { depthCompare: 'always', depthWriteEnabled: false },
    }),
    new PolygonLayer<Ring>({
      id: 'tpl-xray-plants',
      data: plants,
      extruded: false,
      filled: true,
      stroked: true,
      pickable: false,
      getPolygon: (row) => row.ring,
      getFillColor: rgba(XRAY_PLANT_HEX, 70),
      getLineColor: rgba(XRAY_PLANT_HEX, 220),
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
      parameters: { depthCompare: 'always', depthWriteEnabled: false },
    }),
    new TextLayer<Note>({
      id: 'tpl-xray-notes',
      data: notes,
      pickable: false,
      billboard: true,
      fontFamily: 'Noto Sans, sans-serif',
      fontSettings: { sdf: true },
      outlineWidth: 3,
      outlineColor: [11, 16, 22, 220],
      getPosition: (row) => row.position,
      getText: (row) => row.text,
      getSize: 11,
      sizeUnits: 'pixels',
      getColor: [232, 226, 214, 230],
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'bottom',
      parameters: { depthCompare: 'always', depthWriteEnabled: false },
    }),
  ];
}

/** The hypsometric tint thins so the mesh reads as glass. The color stops stay. */
export function syncXrayGround(map: MapLibreMap): void {
  if (!map.getLayer?.(HYPSO_LAYER_ID)) return;
  try {
    map.setPaintProperty(HYPSO_LAYER_ID, 'color-relief-opacity', xrayOn() ? GROUND_OPACITY : 1);
  } catch {
    /* style still settling */
  }
}

export function useXrayScene(mapRef: MapRef, ready: boolean): void {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let last = '';
    const run = () => {
      if (isCameraMoving()) return;
      syncXrayGround(map);
      if (!xrayOn()) {
        if (last !== 'off') {
          last = 'off';
          setXrayDeckLayers([]);
        }
        return;
      }
      const key = `on|${terrainRevision()}|${map.getZoom().toFixed(1)}`;
      if (key === last) return;
      last = key;
      void loadPlace().then((place) => {
        if (!xrayOn() || last !== key) return;
        setXrayDeckLayers(buildXrayLayers(map, place));
      });
    };
    run();
    const unsub = subscribeXray(() => {
      last = '';
      run();
    });
    const unsubDem = subscribeTerrainRevision(() => {
      last = '';
      run();
    });
    map.on('idle', run);
    return () => {
      unsub();
      unsubDem();
      map.off('idle', run);
      setXrayDeckLayers([]);
      try { map.setPaintProperty(HYPSO_LAYER_ID, 'color-relief-opacity', 1); } catch { /* map already gone */ }
    };
  }, [mapRef, ready]);
}
