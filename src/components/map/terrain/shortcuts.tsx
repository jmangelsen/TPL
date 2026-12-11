import { useEffect, useState, type RefObject } from 'react';
import type { Map } from 'maplibre-gl';
import { getLighting, setLighting } from '../../../lib/terrain/lighting';
import { resetOrbit } from '../../../lib/terrain/navigate';
import { toggleContours } from '../../../lib/terrain/uiBus';
import { toggleClash } from '../../../lib/clash/uiBus';
import './terrain.css';

export function DockSkeleton() {
  return (
    <aside className="tpl-dock tpl-terrain-studio" aria-busy="true" aria-label="Loading map tools">
      <div className="tpl-skel"><span /><span /><span /></div>
    </aside>
  );
}

/** 3 toggles 3D, N night, R reset, C contours, ? this sheet. Ignored while typing. */
export function MapShortcuts({
  mapRef,
  mode3d,
  setMode3d,
}: {
  mapRef: RefObject<Map | null>;
  mode3d: boolean;
  setMode3d: (on: boolean) => void;
}) {
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        setHelp((open) => !open);
        return;
      }
      if (event.key === '3') {
        setMode3d(!mode3d);
        return;
      }
      if (event.key === 'n' || event.key === 'N') {
        const night = getLighting().preset === 'night';
        setLighting({ preset: night ? 'day' : 'night' });
        if (!night && !mode3d) setMode3d(true);
        return;
      }
      if ((event.key === 'r' || event.key === 'R') && mode3d && mapRef.current) {
        resetOrbit(mapRef.current, null);
        return;
      }
      if (event.key === 'c' || event.key === 'C') {
        if (event.shiftKey) {
          toggleClash();
          return;
        }
        toggleContours();
        if (!mode3d) setMode3d(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mapRef, mode3d, setMode3d]);

  if (!help) return null;
  return (
    <div className="tpl-help" role="dialog" aria-label="Keyboard shortcuts">
      <div className="tpl-help-h">Shortcuts</div>
      <ul>
        <li><kbd>3</kbd> Toggle 3D</li>
        <li><kbd>N</kbd> Night</li>
        <li><kbd>R</kbd> Reset orbit</li>
        <li><kbd>C</kbd> Contours</li>
        <li><kbd>Shift</kbd>+<kbd>C</kbd> Clash markers</li>
        <li><kbd>?</kbd> This list</li>
      </ul>
      <button type="button" onClick={() => setHelp(false)}>Close</button>
    </div>
  );
}
