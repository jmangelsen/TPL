/**
 * /map on Cesium. Camera links, layers, and the filter menu stay the same.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { TX_BAND_DEFS } from '../../../lib/gridTheme';
import { FUEL_TYPES } from '../../../lib/gridStyle';
import { CAMERA_PRESETS, bindCameraUrl, launchView } from '../../../lib/map/cameraLink';
import { attachPerfFrames } from '../../../lib/map/perf';
import { buildDataCenterCard, buildPlantCard, buildSubstationCard, buildTransmissionCard } from '../../../lib/cardModels';
import type { BannerEvent } from '../../../lib/outageBanner/types';
import {
  EXAGGERATION_DEFAULT,
  EXAGGERATION_MAX,
  EXAGGERATION_MIN,
} from '../../../lib/cesium/style';
import { mountCesium, type CesiumAdapter, type MapFlags, type PickHit } from '../../../lib/cesium/mount';
import { FilterPanel } from '../FilterPanel';
import { GridViewToggle, type GridView } from '../grid3d/GridViewToggle';
import { InfoCard, type InspectedFeature } from '../InfoCard';
import { MapContextMenu } from '../MapContextMenu';
import { OutageBanner } from '../outage-banner/OutageBanner';
import type { LayerVisibility, TechFilter, TxBandFilter } from '../InfrastructureMap';
import './cesiumMap.css';

const TECHS = Object.fromEntries(FUEL_TYPES.map((item) => [item.id, true])) as TechFilter;
const BANDS = Object.fromEntries(TX_BAND_DEFS.map((band) => [band.id, true])) as TxBandFilter;

export function CesiumMap() {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ReturnType<typeof mountCesium> | null>(null);
  const mapRef = useRef<CesiumAdapter | null>(null);
  const weatherRef = useRef<(events: BannerEvent[]) => void>(() => {});
  const launch = useMemo(() => launchView(window.location.href, CAMERA_PRESETS[0]), []);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [exaggeration, setExaggeration] = useState(EXAGGERATION_DEFAULT);
  const [view, setView] = useState<GridView>(launch.realistic ? 'realistic' : 'analysis');
  const [spin, setSpin] = useState(false);
  const [weather, setWeather] = useState(launch.realistic);
  const [roads, setRoads] = useState(true);
  const [buildings, setBuildings] = useState(true);
  const [labelsOn, setLabelsOn] = useState(true);
  const [layerVis, setLayerVis] = useState<LayerVisibility>({
    plants: true,
    transmission: true,
    substations: true,
    dataCenters: true,
    water: true,
  });
  const [tech, setTech] = useState<TechFilter>(TECHS);
  const [bands, setBands] = useState<TxBandFilter>(BANDS);
  const [inspected, setInspected] = useState<InspectedFeature | null>(null);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));

  const flags = useMemo<MapFlags>(() => ({
    plants: layerVis.plants,
    transmission: layerVis.transmission,
    substations: layerVis.substations,
    dataCenters: layerVis.dataCenters,
    water: layerVis.water,
    roads,
    buildings,
    labels: labelsOn,
    realistic: view === 'realistic',
    tech,
    bands,
    spin: spin && view === 'realistic',
  }), [layerVis, roads, buildings, labelsOn, view, tech, bands, spin]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let handle: ReturnType<typeof mountCesium>;
    try {
      handle = mountCesium(host, {
        view: launch.view,
        flags,
        onPick: (hit, screen) => setInspected(hit ? cardFor(hit, screen) : null),
        onReady: () => setReady(true),
      });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : 'This browser could not start the 3D map.');
      return;
    }
    handleRef.current = handle;
    mapRef.current = handle.adapter;
    const stopUrl = bindCameraUrl(handle.adapter);
    if (new URL(window.location.href).searchParams.get('perf') === '1') attachPerfFrames();
    return () => {
      stopUrl();
      handle.destroy();
      handleRef.current = null;
      mapRef.current = null;
    };
    // The viewer is created once. Later flag changes go through setFlags.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch.view]);

  useEffect(() => {
    handleRef.current?.setFlags(flags);
  }, [flags]);

  useEffect(() => {
    handleRef.current?.setExaggeration(exaggeration);
  }, [exaggeration]);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  weatherRef.current = (events) => {
    handleRef.current?.setWeather(events.map((event) => `${event.title} ${event.detail ?? ''}`));
  };
  const onShown = useCallback((events: BannerEvent[]) => weatherRef.current(events), []);

  const toggleLayer = (key: keyof LayerVisibility) => {
    setLayerVis((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const toggleBand = (band: keyof TxBandFilter) => {
    setBands((prev) => ({ ...prev, [band]: !prev[band] }));
  };

  return (
    <div className="tpl-map-root tpl-cesium-root" style={{ position: 'fixed', inset: 0 }}>
      <div ref={hostRef} className="tpl-cesium-host" />
      {failed && (
        <div className="tpl-cesium-error" role="alert">
          The 3D map did not start. {failed}
        </div>
      )}
      <FilterPanel
        layerVis={layerVis}
        onToggleLayer={toggleLayer}
        techFilter={tech}
        onToggleTech={(name) => setTech((prev) => ({ ...prev, [name]: !prev[name] }))}
        txBands={bands}
        onToggleTxBand={toggleBand}
        onSearchSelect={(hit) => {
          const zoom = 'zoom' in hit ? hit.zoom : hit.type === 'transmission' ? 12 : 14;
          handleRef.current?.flyTo({ lon: hit.center[0], lat: hit.center[1], zoom });
        }}
      />
      <GridViewToggle
        view={view}
        onView={setView}
        spin={spin}
        onSpin={setSpin}
        note="Terrarium terrain · NASA night lights"
        weather={weather}
        onWeather={setWeather}
        besidePanel
      />
      <OutageBanner
        mapRef={mapRef as unknown as React.RefObject<MapLibreMap | null>}
        mapReady={ready}
        showWeather={weather}
        onShown={onShown}
      />
      <MapContextMenu
        mapRef={mapRef as unknown as React.RefObject<MapLibreMap | null>}
        mapReady={ready}
        layerVis={layerVis}
        onToggleLayer={toggleLayer}
        txBands={bands}
        onToggleTxBand={(band) => toggleBand(band)}
        cityControls={{
          roads,
          buildings,
          labels: labelsOn,
          setRoads,
          setBuildings,
          setLabels: setLabelsOn,
        }}
      />
      {inspected && (
        <InfoCard inspected={inspected} mapWidth={size.w} mapHeight={size.h} onClose={() => setInspected(null)} />
      )}
      <div className="tpl-cesium-credit">
        Terrain: AWS Terrarium · Basemap © Esri · Roads © OpenStreetMap · Night lights: NASA VIIRS
      </div>
      <div className="tpl-cesium-tools">
        <button type="button" className="tpl-cesium-north" onClick={() => handleRef.current?.faceNorth()}>
          North
        </button>
        <label className="tpl-cesium-exag">
          Relief
          <input
            type="range"
            min={EXAGGERATION_MIN}
            max={EXAGGERATION_MAX}
            step={0.1}
            value={exaggeration}
            aria-label="Terrain exaggeration"
            onChange={(event) => setExaggeration(Number(event.target.value))}
          />
          <span>{exaggeration.toFixed(1)}</span>
        </label>
      </div>
    </div>
  );
}

function cardFor(hit: PickHit, screen: { x: number; y: number }): InspectedFeature {
  const base = { lngLat: hit.lngLat, screenPoint: screen, pinned: true };
  if (hit.kind === 'plant') return buildPlantCard(hit.props, base);
  if (hit.kind === 'substation') return buildSubstationCard(hit.props, base);
  if (hit.kind === 'dataCenter') return buildDataCenterCard(hit.props, base);
  return buildTransmissionCard(hit.props, base);
}
