import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { highlightLinesForEvents } from '../../../lib/outageBanner/intersectLines';
import type { BannerEvent } from '../../../lib/outageBanner/types';
import { nwsHitsView } from '../../../lib/outageBanner/viewFilter';
import { setOutageLineData } from './outageLineLayers';
import { useOutageEvents } from './useOutageEvents';
import './outageBanner.css';

interface OutageBannerProps {
  mapRef: React.RefObject<MapLibreMap | null>;
  mapReady: boolean;
  /** Realistic starts with live weather. Analysis stays clear until this is on. */
  showWeather?: boolean;
  /** The events actually on screen, after the viewport filter and the flicker hold. */
  onShown?: (events: BannerEvent[]) => void;
}

function tone(event: BannerEvent): string {
  if (event.kind === 'nws') return 'is-nws';
  if (event.kind === 'outage') return 'is-outage';
  return `is-${event.kind}`;
}

function kindLabel(event: BannerEvent): string {
  if (event.kind === 'psps') return 'PSPS';
  if (event.kind === 'stress') return 'Grid';
  if (event.kind === 'nws') return 'Weather';
  return 'Outage';
}

function fitEvent(map: MapLibreMap, event: BannerEvent) {
  if (!event.fit) return;
  const phone = window.matchMedia('(max-width: 767px)').matches;
  const legendOpen = !document.querySelector('.tpl-legend-sidebar.is-collapsed') && !phone;
  map.fitBounds(event.fit, {
    padding: phone
      ? { top: 120, right: 24, bottom: 96, left: 56 }
      : { top: 92, right: 48, bottom: 48, left: legendOpen ? 330 : 80 },
    duration: 900,
    maxZoom: 10,
    essential: true,
  });
}

function sameBanner(a: BannerEvent[], b: BannerEvent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].title !== b[i].title || a[i].stale !== b[i].stale || a[i].asOfLabel !== b[i].asOfLabel) return false;
  }
  return true;
}

function localEvents(map: MapLibreMap, events: BannerEvent[]): BannerEvent[] {
  const bounds = map.getBounds();
  const center = map.getCenter();
  const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
  return events.filter((event) => nwsHitsView(event, view, center));
}

export function OutageBanner({ mapRef, mapReady, showWeather = true, onShown }: OutageBannerProps) {
  const { events, dismiss, fixtureOn, setFixtureOn, dev } = useOutageEvents();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shown, setShown] = useState<BannerEvent[]>([]);
  const [zoom, setZoom] = useState<number | null>(null);
  const holdUntil = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const top = shown[0];
  const rest = shown.slice(1);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      setShown((prev) => {
        const next = events.filter((event) => event.kind !== 'nws');
        return sameBanner(prev, next) ? prev : next;
      });
      return;
    }
    const apply = () => {
      setZoom(map.getZoom());
      const local = localEvents(map, events).filter((event) => showWeather || event.kind !== 'nws');
      onShown?.(local);
      setShown((prev) => {
        if (sameBanner(prev, local)) return prev;
        if (!local.length && prev.length && Date.now() < holdUntil.current) return prev;
        if (local.length) holdUntil.current = Date.now() + 2500;
        return local;
      });
    };
    apply();
    let timer = 0;
    const onIdle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 450);
    };
    map.on('idle', onIdle);
    return () => {
      map.off('idle', onIdle);
      window.clearTimeout(timer);
    };
  }, [events, mapReady, mapRef, showWeather, onShown]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (typeof (map as { getSource?: unknown }).getSource !== 'function') return;
    const controller = new AbortController();
    highlightLinesForEvents(shown, controller.signal)
      .then((collection) => {
        if (!controller.signal.aborted) setOutageLineData(map, collection);
      })
      .catch(() => {
        if (!controller.signal.aborted) setOutageLineData(map, { type: 'FeatureCollection', features: [] });
      });
    return () => controller.abort();
  }, [shown, mapReady, mapRef]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [menuOpen]);

  const focus = (event: BannerEvent) => {
    setMenuOpen(false);
    const map = mapRef.current;
    if (map) fitEvent(map, event);
  };

  return (
    <>
      {dev && !top && (
        <button
          type="button"
          className="tpl-outage-fixture-float"
          data-testid="outage-fixture-toggle"
          aria-pressed={fixtureOn}
          onClick={() => setFixtureOn(!fixtureOn)}
        >
          {fixtureOn ? 'Fixture on' : 'Fixture'}
        </button>
      )}
      {top && (
        <div ref={rootRef} className={'tpl-outage-banner' + (zoom != null && zoom < 6 ? ' is-chip' : '')} role="region" aria-label="Major grid event" data-testid="outage-banner">
          <div className="tpl-outage-banner-bar">
            <button type="button" className="tpl-outage-banner-main" onClick={() => focus(top)}>
              <span className={'tpl-outage-sev ' + tone(top)}>{kindLabel(top)}</span>
              <span className="tpl-outage-copy">
                <span className="tpl-outage-title">{top.title}</span>
                <span className="tpl-outage-meta">
                  <span className="tpl-outage-meta-text">
                    {top.detail ? `${top.detail} · ` : ''}
                    {`${top.sourceLabel} · as of ${top.asOfLabel}`}
                  </span>
                  {top.stale && <span className="tpl-outage-stale">Stale</span>}
                </span>
              </span>
            </button>
            {top.sourceUrl && (
              <a className="tpl-outage-source" href={top.sourceUrl} target="_blank" rel="noreferrer">Source</a>
            )}
            {dev && fixtureOn && (
              <button type="button" className="tpl-outage-fixture-pill" onClick={() => setFixtureOn(false)}>Dev fixture</button>
            )}
            {rest.length > 0 && (
              <button
                type="button"
                className="tpl-outage-more"
                aria-expanded={menuOpen}
                data-testid="outage-banner-more"
                onClick={() => setMenuOpen((open) => !open)}
              >
                +{rest.length} more
              </button>
            )}
            <button type="button" className="tpl-outage-dismiss" aria-label="Dismiss for this session" onClick={() => dismiss(shown.map((event) => event.id))}>
              ×
            </button>
          </div>
          {menuOpen && (
            <ul className="tpl-outage-menu">
              {rest.map((event) => (
                <li key={event.id} className="tpl-outage-menu-row">
                  <button type="button" data-testid="outage-banner-item" onClick={() => focus(event)}>
                    <div className="tpl-outage-menu-title">{event.title}</div>
                    <div className="tpl-outage-menu-detail">
                      {event.detail ? `${event.detail} · ` : ''}
                      {event.sourceLabel} · as of {event.asOfLabel}
                      {event.stale ? ' · stale' : ''}
                    </div>
                  </button>
                  {event.sourceUrl && (
                    <a href={event.sourceUrl} target="_blank" rel="noreferrer">Source</a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
