import type { FeatureCollection, Point } from 'geojson';
import type { Map } from 'maplibre-gl';
import type { Layer } from '@deck.gl/core';
import { assembleOsm } from './assemble';
import { bladeLayer, staticGridLayers } from './deckLayers';
import { clearDrapedLayers, syncDrapedLayers } from './drape';
import type { BBox } from './geo';
import { fetchOsm } from './overpass';
import { rememberGridRecords } from './records';
import { seatScene, type SeatedScene } from './scene';
import { fetchSolarArrays, fetchWindTurbines } from './usgs';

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
  assembled: ReturnType<typeof assembleOsm>;
  turbines: Awaited<ReturnType<typeof fetchWindTurbines>>;
  solar: Awaited<ReturnType<typeof fetchSolarArrays>>;
};

const emptyAssembled = (): Bundle['assembled'] => ({ towers: [], spans: [], plants: [] });

let staticKey = '';
let staticLayers: Layer[] = [];

const wantTech = (techOn: Record<string, boolean> | null, tech: string) => techOn == null || techOn[tech] !== false;

/**
 * Each source seats on its own. A slow Overpass mirror must not hold back
 * turbines and solar arrays that have already arrived.
 * `onPartial` is called as each source finishes, then once with pending false.
 * The bundle object is reused, so callers copy what they need before returning.
 */
export async function loadBundle(
  input: GridLoadInput,
  onPartial?: (bundle: Bundle, errors: string[], pending: boolean) => void,
): Promise<{ bundle: Bundle; errors: string[] }> {
  const errors: string[] = [];
  const bundle: Bundle = { assembled: emptyAssembled(), turbines: [], solar: [] };
  const needOsm = input.transmissionVisible || input.plantsVisible;
  const needWind = input.plantsVisible && wantTech(input.techOn, 'Wind');
  const needSolar = input.plantsVisible && wantTech(input.techOn, 'Solar');
  const publish = () => {
    if (!input.signal.aborted) onPartial?.(bundle, errors.slice(), true);
  };
  const jobs: Promise<void>[] = [];

  if (needOsm) {
    jobs.push((async () => {
      try {
        const osm = await fetchOsm(input.bbox, input.signal);
        if (input.signal.aborted || !osm) return;
        const assembled = assembleOsm(osm, input.transmissionVisible ? input.bands : null);
        if (!input.transmissionVisible) {
          assembled.towers = [];
          assembled.spans = [];
        }
        if (!input.plantsVisible) assembled.plants = [];
        bundle.assembled = assembled;
        publish();
      } catch (err) {
        if (input.signal.aborted) return;
        errors.push(err instanceof Error ? err.message : 'OpenStreetMap failed');
        publish();
      }
    })());
  }
  if (needWind) {
    jobs.push(fetchWindTurbines(input.bbox, input.signal).then((rows) => {
      if (input.signal.aborted) return;
      bundle.turbines = rows;
      publish();
    }).catch((err: unknown) => {
      if (input.signal.aborted) return;
      errors.push(err instanceof Error ? err.message : 'USWTDB failed');
      publish();
    }));
  }
  if (needSolar) {
    jobs.push(fetchSolarArrays(input.bbox, input.signal).then((rows) => {
      if (input.signal.aborted) return;
      bundle.solar = rows;
      publish();
    }).catch((err: unknown) => {
      if (input.signal.aborted) return;
      errors.push(err instanceof Error ? err.message : 'USPVDB failed');
      publish();
    }));
  }

  await Promise.all(jobs);
  if (!input.signal.aborted) onPartial?.(bundle, errors.slice(), false);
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
export function layersFor(scene: SeatedScene, spinDeg: number, rebuildStatic: boolean): Layer[] {
  if (rebuildStatic || scene.key !== staticKey) {
    staticLayers = staticGridLayers(scene);
    staticKey = scene.key;
    rememberGridRecords(scene.records);
  }
  const blades = bladeLayer(scene.turbines, spinDeg);
  return blades ? [...staticLayers, blades] : staticLayers;
}

export function resetLayers(): void {
  staticKey = '';
  staticLayers = [];
}

export function syncDrape(map: Map, scene: SeatedScene): void {
  syncDrapedLayers(map, scene.solar, scene.footprints);
}

export function clearDrape(map: Map): void {
  try {
    clearDrapedLayers(map);
  } catch {
    /* style already gone */
  }
}
