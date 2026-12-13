import type { FeatureCollection, Point } from 'geojson';
import type { Map } from 'maplibre-gl';
import type { Layer } from '@deck.gl/core';
import type { PlantDraft, SpanDraft, TowerDraft } from './assemble';
import { bladeLayer, staticGridLayers, type PlantPalette } from './deckLayers';
import { clearDrapedLayers, maskBasemapBuildings, syncDrapedLayers } from './drape';
import { haversineM, type BBox } from './geo';
import { rememberGridRecords } from './records';
import { seatScene, type SeatedScene } from './scene';
import { loadGridTiles } from './tileSource';
import type { SolarArray, WindTurbine } from './usgs';
import { detailFade } from './lod';
import { loadPlace, placeHits, placePower } from '../places/localExtract';
import { voltageAllowed } from './voltage';

export type GridLoadInput = {
  bbox: BBox;
  bands: Record<string, boolean> | null;
  techOn: Record<string, boolean> | null;
  plantsVisible: boolean;
  transmissionVisible: boolean;
  eia: FeatureCollection<Point> | null | undefined;
  signal: AbortSignal;
};

type Bundle = {
  assembled: { towers: TowerDraft[]; spans: SpanDraft[]; plants: PlantDraft[] };
  turbines: WindTurbine[];
  solar: SolarArray[];
};

const emptyAssembled = (): Bundle['assembled'] => ({ towers: [], spans: [], plants: [] });

let staticKey = '';
let staticViewKey = '';
let staticLayers: Layer[] = [];

const wantTech = (techOn: Record<string, boolean> | null, tech: string) => techOn == null || techOn[tech] !== false;

/**
 * Towers, spans, turbines, and solar arrays come from the static PMTiles
 * archive. The bundle object is reused, so callers copy what they need.
 */
export async function loadBundle(
  input: GridLoadInput,
  onPartial?: (bundle: Bundle, errors: string[], pending: boolean) => void,
): Promise<{ bundle: Bundle; errors: string[] }> {
  const errors: string[] = [];
  const bundle: Bundle = { assembled: emptyAssembled(), turbines: [], solar: [] };
  const needTiles = input.transmissionVisible || input.plantsVisible;
  if (!needTiles) {
    onPartial?.(bundle, errors, false);
    return { bundle, errors };
  }
  try {
    const tiles = await loadGridTiles(input.bbox, input.signal);
    if (!input.signal.aborted) {
      const bands = input.transmissionVisible ? input.bands : null;
      bundle.assembled = {
        towers: input.transmissionVisible
          ? tiles.towers.filter((tower) => voltageAllowed(tower.voltageKv, bands)).slice(0, 4000)
          : [],
        spans: input.transmissionVisible
          ? tiles.spans.filter((span) => voltageAllowed(span.voltageKv, bands)).slice(0, 6000)
          : [],
        plants: input.plantsVisible ? tiles.plants : [],
      };
      bundle.turbines = input.plantsVisible && wantTech(input.techOn, 'Wind') ? tiles.turbines : [];
      bundle.solar = input.plantsVisible && wantTech(input.techOn, 'Solar') ? tiles.solar : [];
      const place = input.transmissionVisible ? placeHits(input.bbox) : null;
      if (place) {
        try {
          const extract = await loadPlace(place);
          const extra = placePower(extract, bands);
          const towers = bundle.assembled.towers;
          const addedTowers = extra.towers.filter((tower) => !towers.some((have) => haversineM([have.lng, have.lat], [tower.lng, tower.lat]) < 12));
          bundle.assembled.towers = [...towers, ...addedTowers].slice(0, 4000);
          const spans = bundle.assembled.spans;
          const addedSpans = extra.spans.filter((span) => !spans.some((have) => have.id === span.id));
          bundle.assembled.spans = [...spans, ...addedSpans].slice(0, 6000);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : 'local grid extract failed');
        }
      }
      onPartial?.(bundle, errors, false);
    }
  } catch (err) {
    if (!input.signal.aborted) {
      errors.push(err instanceof Error ? err.message : '3D grid tiles failed');
      onPartial?.(bundle, errors, false);
    }
  }
  return { bundle, errors };
}

export function seatBundle(bundle: Bundle, input: Omit<GridLoadInput, 'signal'>, terrain: (lng: number, lat: number) => number | null, bboxKey: string, zoom?: number): SeatedScene {
  return seatScene({
    towers: bundle.assembled.towers,
    spans: bundle.assembled.spans,
    plants: bundle.assembled.plants,
    turbines: bundle.turbines,
    solar: bundle.solar,
    eia: input.eia,
    techOn: input.techOn,
    plantsVisible: input.plantsVisible,
    transmissionVisible: input.transmissionVisible,
    terrain,
    bboxKey,
    zoom,
  });
}

/** Deck layers for one scene. Blade orientation is the only thing that changes while spinning. */
export function layersFor(scene: SeatedScene, spinDeg: number, rebuildStatic: boolean, zoom = 16, palette: PlantPalette = 'analysis'): Layer[] {
  const key = `${scene.key}@${zoom.toFixed(1)}@${palette}`;
  const geometryChanged = rebuildStatic || scene.key !== staticKey;
  if (geometryChanged || key !== staticViewKey) {
    staticLayers = staticGridLayers(scene, zoom, palette);
    staticKey = scene.key;
    staticViewKey = key;
    if (geometryChanged) rememberGridRecords(scene.records);
  }
  const blades = bladeLayer(scene.turbines, spinDeg);
  return blades ? [...staticLayers, blades] : staticLayers;
}

export function resetLayers(): void {
  staticKey = '';
  staticViewKey = '';
  staticLayers = [];
}

export function syncDrape(map: Map, scene: SeatedScene): void {
  syncDrapedLayers(map, scene.solar, scene.footprints);
  // OSM extrusions sit in the same footprints and paint pitch-black over the lit models.
  const modeled = new Set(scene.plants.map((plant) => plant.record.id));
  const rings: [number, number][][] = [];
  for (const foot of scene.footprints) {
    if (!modeled.has(foot.gid)) continue;
    for (const ring of foot.rings) if (ring.length >= 4) rings.push(ring);
  }
  maskBasemapBuildings(map, rings);
}

export function clearDrape(map: Map): void {
  try {
    clearDrapedLayers(map);
  } catch {
    /* style already gone */
  }
}
