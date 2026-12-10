import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';

/** Keyless Terrarium DEM. Same source as hillshade. No env var. */
export const TERRAIN_EXAGGERATION = 1.4;
export const VIEW3D_PITCH = 52;
export const VIEW3D_MAX_PITCH = 68;

/**
 * Screen-space lift in pixels, one value per voltage band.
 * MapLibre 6 has no line-z-offset, so each voltage layer is translated up the
 * viewport. The lines stay draped on the terrain mesh; higher classes sit higher
 * in the tilted view. Clicks still hit the same MapLibre layers.
 */
export const BAND_LIFT_PX: Record<string, number> = {
  '735plus': 28,
  '500-734': 20,
  '345-499': 14,
  '230-344': 8,
  '100-229': 4,
  '69-99': 0,
};

const SKY_ON = {
  'sky-color': '#070b12',
  'horizon-color': '#1c2838',
  'fog-color': '#0e141c',
  'sky-horizon-blend': 0.62,
  'horizon-fog-blend': 0.4,
  'fog-ground-blend': 0.1,
  'atmosphere-blend': 0.5,
};

const SKY_OFF = {
  'atmosphere-blend': 0,
  'fog-ground-blend': 0,
  'horizon-fog-blend': 0,
  'sky-horizon-blend': 0,
};

const HIGHLIGHT_IDS = [
  'tx-highlighted',
  'tx-highlighted-glow',
  'route-tx-largest',
  'route-tx-largest-glow',
  'route-tx-start',
  'route-tx-start-glow',
];

export function liftPxForVoltage(kv: number): number {
  if (kv >= 735) return BAND_LIFT_PX['735plus'];
  if (kv >= 500) return BAND_LIFT_PX['500-734'];
  if (kv >= 345) return BAND_LIFT_PX['345-499'];
  if (kv >= 230) return BAND_LIFT_PX['230-344'];
  if (kv >= 100) return BAND_LIFT_PX['100-229'];
  return 0;
}

function liftExpr(px: number): ExpressionSpecification {
  const stop = (scale: number): ExpressionSpecification => ['literal', [0, -Math.round(px * scale)]];
  return ['interpolate', ['linear'], ['zoom'], 3, stop(0.7), 6, stop(1), 9, stop(1.15), 12, stop(1.3)];
}

function setLineLift(map: Map, id: string, px: number): void {
  if (!map.getLayer(id)) return;
  try {
    map.setPaintProperty(id, 'line-translate-anchor', 'viewport');
    map.setPaintProperty(id, 'line-translate', px > 0 ? liftExpr(px) : [0, 0]);
  } catch (err) {
    console.warn('[3d] line lift skipped', id, err);
  }
}

/** Raise transmission (and the trace highlight) by voltage class. Safe to call often. */
export function syncVoltageLift(map: Map, on: boolean, highlightPx = 14): void {
  for (const band of TX_BAND_DEFS) {
    const px = on ? (BAND_LIFT_PX[band.id] ?? 0) : 0;
    setLineLift(map, `tx-${band.id}`, px);
    setLineLift(map, `tx-glow-${band.id}`, px);
  }
  const hi = on ? highlightPx : 0;
  for (const id of HIGHLIGHT_IDS) setLineLift(map, id, hi);
  if (map.getLayer('tx-voltage-labels')) {
    try {
      map.setPaintProperty('tx-voltage-labels', 'text-translate-anchor', 'viewport');
      map.setPaintProperty('tx-voltage-labels', 'text-translate', on ? [0, -Math.round(highlightPx * 0.6)] : [0, 0]);
    } catch {
      /* symbol paint differs across styles */
    }
  }
}

/** Ground-truth context lines are one layer, so color carries voltage and the whole set lifts together. */
export function syncContextLines(map: Map, on: boolean): void {
  const core = 'context-transmission-layer';
  const glow = 'context-transmission-glow';
  if (map.getLayer(core)) {
    map.setPaintProperty(
      core,
      'line-color',
      on
        ? ([
            'step',
            ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0],
            '#6B4FA8',
            100, '#4B55B8',
            230, '#5B63C9',
            345, '#22C7C9',
            500, '#3DE8D0',
            735, '#F4F7FA',
          ] as ExpressionSpecification)
        : '#C4CBD3',
    );
  }
  if (map.getLayer(glow)) {
    map.setPaintProperty(glow, 'line-color', on ? '#9AA4B2' : '#6B7480');
  }
  setLineLift(map, core, on ? 10 : 0);
  setLineLift(map, glow, on ? 10 : 0);
}

function lockFlat(map: Map): void {
  map.setMaxPitch(0);
  map.dragRotate.disable();
  map.touchZoomRotate.disableRotation();
  map.touchPitch.disable();
  map.keyboard.disableRotation();
}

function unlockTilt(map: Map): void {
  map.setMaxPitch(VIEW3D_MAX_PITCH);
  map.dragRotate.enable();
  map.touchZoomRotate.enableRotation();
  map.touchPitch.enable();
  map.keyboard.enableRotation();
}

/**
 * Turn terrain, tilt, and rotate on or off.
 * `animate` eases the camera. The first lock on load passes false so the map does not twitch.
 */
export function applyCamera3d(map: Map, on: boolean, animate: boolean): () => void {
  if (on) {
    ensureTerrainSource(map);
    unlockTilt(map);
    try {
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION });
    } catch (err) {
      console.warn('[3d] terrain unavailable', err);
    }
    try {
      map.setSky(SKY_ON);
    } catch {
      /* sky is optional */
    }
    if (animate && map.getPitch() < 18) {
      map.easeTo({ pitch: VIEW3D_PITCH, duration: 800 });
    }
    return () => {};
  }

  try {
    map.setTerrain(null);
  } catch {
    /* already flat */
  }
  try {
    map.setSky(SKY_OFF);
  } catch {
    /* sky is optional */
  }
  const pitched = map.getPitch() > 1 || Math.abs(map.getBearing()) > 1;
  if (animate && pitched) {
    map.easeTo({ pitch: 0, bearing: 0, duration: 650 });
    const finish = () => lockFlat(map);
    map.once('moveend', finish);
    return () => {
      map.off('moveend', finish);
    };
  }
  if (pitched) map.jumpTo({ pitch: 0, bearing: 0 });
  lockFlat(map);
  return () => {};
}
