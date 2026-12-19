import type { Map as MaplibreMap } from 'maplibre-gl';

/** MapLibre extrusion. Deck masses were not reaching the local preview. */
export const BUILDING_VOLUME_ID = 'tpl-building-volume';

const NIGHT_MASS = '#3c4856';
const DAY_MASS = '#8d98a4';

/**
 * A low prism for every mapped footprint. Untagged buildings get 6 m, which
 * is one storey, not a scaled tower. The flat fill stays until this layer exists.
 */
export function syncBuildingVolume(map: MaplibreMap, night = 1): void {
  if (!map.getSource('openmaptiles')) return;
  const nightish = night >= 0.55;
  const color = nightish ? NIGHT_MASS : DAY_MASS;
  const height: unknown[] = [
    'case',
    ['>', ['to-number', ['coalesce', ['get', 'render_height'], 0]], 0], ['to-number', ['get', 'render_height']],
    ['>', ['to-number', ['coalesce', ['get', 'height'], 0]], 0], ['to-number', ['get', 'height']],
    6,
  ];
  if (!map.getLayer(BUILDING_VOLUME_ID)) {
    const before = map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
    map.addLayer({
      id: BUILDING_VOLUME_ID,
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': color,
        'fill-extrusion-height': height as never,
        'fill-extrusion-base': ['coalesce', ['to-number', ['get', 'render_min_height']], 0] as never,
        'fill-extrusion-opacity': nightish ? 0.96 : 0.88,
        'fill-extrusion-vertical-gradient': true,
      },
    }, before);
  } else {
    map.setPaintProperty(BUILDING_VOLUME_ID, 'fill-extrusion-color', color);
    map.setPaintProperty(BUILDING_VOLUME_ID, 'fill-extrusion-opacity', nightish ? 0.96 : 0.88);
  }
  const before = map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
  if (before) {
    try { map.moveLayer(BUILDING_VOLUME_ID, before); } catch { /* the volume stays where it was added */ }
  }
  if (map.getLayer('building')) {
    try { map.setLayoutProperty('building', 'visibility', 'none'); } catch { /* flat fill is optional */ }
  }
}
