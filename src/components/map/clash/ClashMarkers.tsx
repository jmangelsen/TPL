import { useEffect, useState, type RefObject } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map } from 'maplibre-gl';
import { readClash, subscribeClash } from '../../../lib/clash/uiBus';

const SOURCE = 'tpl-clash-markers';
const LAYER = 'tpl-clash-markers';

/** Shift+C draws the clash report. Each point carries its camera deep link. */
export function ClashMarkers({ mapRef, ready }: { mapRef: RefObject<Map | null>; ready: boolean }) {
  const [on, setOn] = useState(false);
  useEffect(() => subscribeClash(() => setOn(readClash())), []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let dead = false;
    let popup: maplibregl.Popup | null = null;

    const clear = () => {
      popup?.remove();
      popup = null;
      if (map.getLayer(LAYER)) map.removeLayer(LAYER);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };

    if (!on) {
      clear();
      return;
    }

    const onClick = (event: maplibregl.MapMouseEvent) => {
      const hits = map.queryRenderedFeatures(event.point, { layers: [LAYER] });
      const props = hits[0]?.properties as { type?: string; severity?: string; magnitudeM?: number; link?: string; detail?: string } | undefined;
      if (!props?.link) return;
      popup?.remove();
      popup = new maplibregl.Popup({ closeButton: true, maxWidth: '320px' })
        .setLngLat(event.lngLat)
        .setHTML(
          `<div style="font:13px/1.4 sans-serif">
            <strong>${props.severity ?? ''} ${props.type ?? ''}</strong>
            <div>${props.magnitudeM ?? ''} m</div>
            <div>${props.detail ?? ''}</div>
            <a href="${props.link}">${props.link}</a>
          </div>`,
        )
        .addTo(map);
    };

    fetch('/data/clash/markers.geojson')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (dead || !data || !map.getStyle()) return;
        map.addSource(SOURCE, { type: 'geojson', data });
        map.addLayer({
          id: LAYER,
          type: 'circle',
          source: SOURCE,
          paint: {
            'circle-radius': 7,
            'circle-color': ['match', ['get', 'severity'], 'high', '#e23b3b', 'medium', '#e07a2f', '#e2c14a'],
            'circle-stroke-color': '#1a120e',
            'circle-stroke-width': 1.5,
            'circle-opacity': 0.92,
          },
        });
        map.on('click', LAYER, onClick);
      })
      .catch(() => { /* markers are optional until a clash report exists */ });

    return () => {
      dead = true;
      map.off('click', LAYER, onClick);
      clear();
    };
  }, [on, ready, mapRef]);

  return null;
}
