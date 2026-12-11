import { useEffect, useRef, type RefObject } from 'react';
import type { Map } from 'maplibre-gl';
import './terrain.css';

export function View3dToggle({
  on,
  onChange,
  besidePanel = false,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  /** Sit left of a right-hand filter panel (ground truth, water). */
  besidePanel?: boolean;
}) {
  return (
    <div className={'tpl-view3d-toggle' + (besidePanel ? ' is-panel-right' : '')} role="group" aria-label="Map view">
      <button type="button" aria-pressed={!on} onClick={() => onChange(false)}>
        2D
      </button>
      <button type="button" aria-pressed={on} onClick={() => onChange(true)} title="Terrain, tilt, and rotate. Right-drag to look around.">
        3D
      </button>
    </div>
  );
}

/** Compass. The needle tracks bearing; clicking it returns the map to north. */
export function NorthReset({
  mapRef,
  active,
  besidePanel = false,
}: {
  mapRef: RefObject<Map | null>;
  active: boolean;
  besidePanel?: boolean;
}) {
  const needleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    const needle = () => {
      const el = needleRef.current;
      if (!el) return;
      el.style.transform = `rotate(${-map.getBearing()}deg)`;
    };
    let frame = 0;
    const sync = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        needle();
      });
    };
    needle();
    map.on('rotate', sync);
    map.on('move', sync);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      map.off('rotate', sync);
      map.off('move', sync);
    };
  }, [mapRef, active]);

  if (!active) return null;
  return (
    <button
      type="button"
      className={'tpl-north-reset' + (besidePanel ? ' is-panel-right' : '')}
      onClick={() => mapRef.current?.rotateTo(0, { duration: 450 })}
      aria-label="Reset north"
      title="Reset north"
    >
      <span ref={needleRef} className="tpl-north-needle" aria-hidden>
        N
      </span>
    </button>
  );
}
