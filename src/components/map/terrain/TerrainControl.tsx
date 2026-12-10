import React, { useEffect, useState } from 'react';
import type { Map } from 'maplibre-gl';
import { elevationMeters, formatElevation } from '../../../lib/terrain/elevation';
import './terrain.css';

export function TerrainToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="tpl-terrain-toggle" role="group" aria-label="Terrain">
      <button type="button" aria-pressed={on} onClick={() => onChange(!on)}>
        Hillshade
      </button>
    </div>
  );
}

export function TerrainReadout({
  mapRef,
  enabled,
}: {
  mapRef: React.RefObject<Map | null>;
  enabled: boolean;
}) {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !enabled) {
      setLabel(null);
      return;
    }
    let timer = 0;
    let generation = 0;
    const sample = (lng: number, lat: number) => {
      window.clearTimeout(timer);
      const ticket = ++generation;
      timer = window.setTimeout(() => {
        const zoom = map.getZoom();
        void elevationMeters(lng, lat, zoom).then((meters) => {
          if (ticket !== generation || meters == null || !Number.isFinite(meters)) return;
          setLabel(formatElevation(meters));
        });
      }, 180);
    };
    const onMove = (event: { lngLat: { lng: number; lat: number } }) => {
      sample(event.lngLat.lng, event.lngLat.lat);
    };
    map.on('mousemove', onMove);
    map.on('click', onMove);
    return () => {
      generation += 1;
      window.clearTimeout(timer);
      map.off('mousemove', onMove);
      map.off('click', onMove);
    };
  }, [mapRef, enabled]);

  if (!enabled || !label) return null;
  return <div className="tpl-terrain-readout">{label}</div>;
}
