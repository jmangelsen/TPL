import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { signOut } from 'firebase/auth';
import { auth } from '../../firebase';
import { loadMapData, type MapData } from '../../lib/mapData';
import { loadDataAsOf, type DataAsOf } from '../../lib/testfit/asOf';
import { dcProfileSnippet } from '../../lib/testfit/dcContext';
import { exportReportsCsv, exportReportsJson, exportSavedCsv, exportSavedJson } from '../../lib/testfit/exportReport';
import { TEST_FIT_CONFIG } from '../../lib/testfit/assumptions';
import { applyFit, climateFromLonLat, resolveScenario, sameSelection, selectionFromPreset, whatFits, type ScenarioSelection } from '../../lib/testfit/engine';
import { nudge, zoomForFootprint, type LonLat } from '../../lib/testfit/footprint';
import { rankLines, type DcRow, type PlantRow, type RawFeature } from '../../lib/testfit/nearest';
import { buildReport, type SiteReport } from '../../lib/testfit/report';
import { formatMw, mapCalloutFromSpec, selectionFromSpec, specFromResult, type BuildingSpec } from '../../lib/testfit/spec';
import { loadSavedSites, MAX_SAVED_SITES, siteFromReport, writeSavedSites, type SavedSite } from '../../lib/testfit/storage';
import { CompareTray } from './CompareTray';
import { ReportCard } from './ReportCard';
import { SpecPanel } from './SpecPanel';
import { TestFitMap, type TestFitMapHandle } from './TestFitMap';

interface Props {
  email: string;
  via: 'role' | 'admins-doc' | 'env' | 'dev-bypass';
}

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const onChange = () => setPhone(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return phone;
}

function plantRows(data: MapData): PlantRow[] {
  return data.plants.features.flatMap((feature) => {
    const coords = feature.geometry?.coordinates;
    if (!coords) return [];
    const props = feature.properties as unknown as { name?: string; capacityMW?: number; plantType?: string; technology?: string };
    return [{
      lng: coords[0],
      lat: coords[1],
      name: props?.name || 'Plant',
      capacityMw: Number(props?.capacityMW) || 0,
      fuel: props?.plantType || props?.technology || 'Other',
    }];
  });
}

function dcRows(data: MapData): DcRow[] {
  return data.dataCenters.features.flatMap((feature) => {
    const coords = feature.geometry?.coordinates;
    if (!coords) return [];
    const props = feature.properties;
    const profile = dcProfileSnippet((props || {}) as unknown as Record<string, unknown>);
    return [{
      lng: coords[0],
      lat: coords[1],
      name: profile.title || props?.name || 'Data center',
      type: props?.type || 'Unknown',
      status: props?.status || 'Unknown',
      powerDrawMw: props?.powerDrawMW == null ? null : Number(props.powerDrawMW),
      profilePower: profile.power,
      profileStatus: profile.status,
      profileSources: profile.sources,
      profileNote: profile.note,
    }];
  });
}

export function TestFitWorkspace({ email, via }: Props) {
  const navigate = useNavigate();
  const phone = usePhone();
  const handleRef = useRef<TestFitMapHandle | null>(null);
  const onReady = useCallback((handle: TestFitMapHandle) => { handleRef.current = handle; }, []);
  const [selection, setSelection] = useState<ScenarioSelection>(() => selectionFromPreset(TEST_FIT_CONFIG.defaultPresetId));
  const [mode, setMode] = useState<'size' | 'fit'>('size');
  const [anchor, setAnchor] = useState<LonLat | null>(null);
  const [center, setCenter] = useState<LonLat | null>(null);
  const [rotation, setRotation] = useState(0);
  const [settle, setSettle] = useState(0);
  const [report, setReport] = useState<SiteReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [saved, setSaved] = useState<SavedSite[]>(() => loadSavedSites());
  const [saveMessage, setSaveMessage] = useState('');
  const [sheet, setSheet] = useState<'spec' | 'report' | 'saved' | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [asOf, setAsOf] = useState<DataAsOf>({
    built: null,
    label: 'Static extract',
    note: 'Grid layers are a static extract. Not a live or real-time feed.',
  });
  const plantsRef = useRef<PlantRow[]>([]);
  const dcsRef = useRef<DcRow[]>([]);
  const fallbackLines = useRef<RawFeature[]>([]);
  const fallbackSubs = useRef<RawFeature[]>([]);
  const centerRef = useRef(center);
  const rotationRef = useRef(rotation);
  const selectionRef = useRef(selection);
  const modeRef = useRef(mode);
  centerRef.current = center;
  rotationRef.current = rotation;
  selectionRef.current = selection;
  modeRef.current = mode;
  const climatePoint = center ?? anchor;
  const spec: BuildingSpec = specFromResult(resolveScenario(
    selection,
    climatePoint ? { center: climatePoint } : { climateId: TEST_FIT_CONFIG.defaultClimateId },
  ));
  const specRef = useRef(spec);
  specRef.current = spec;

  useEffect(() => {
    let dead = false;
    loadMapData().then((data) => {
      if (dead) return;
      setMapData(data);
      plantsRef.current = plantRows(data);
      dcsRef.current = dcRows(data);
      fallbackSubs.current = data.substations.features.map((feature) => ({
        geometry: feature.geometry,
        properties: feature.properties as unknown as Record<string, unknown>,
      }));
      fallbackLines.current = (data.transmission?.features || []).map((feature) => ({
        geometry: feature.geometry,
        properties: feature.properties as unknown as Record<string, unknown>,
      }));
    }).catch(() => undefined);
    loadDataAsOf().then((stamp) => { if (!dead) setAsOf(stamp); });
    return () => { dead = true; };
  }, []);

  useEffect(() => {
    const origin = centerRef.current;
    const handle = handleRef.current;
    if (!origin || !handle || !mapData) return;
    let dead = false;
    setBusy(true);
    handle.probe(origin).then((hits) => {
      if (dead) return;
      const lineFeatures = hits.lines.length ? hits.lines : fallbackLines.current;
      const subFeatures = hits.subs.length ? hits.subs : fallbackSubs.current;
      const climateId = climateFromLonLat(origin[0], origin[1]);
      let active = selectionRef.current;
      let fit: SiteReport['fit'] = null;
      if (modeRef.current === 'fit') {
        const ranked = rankLines(origin, lineFeatures);
        const applied = applyFit(whatFits(
          ranked.map((line) => ({ miles: line.miles, voltageKv: line.voltageKv })),
          { climateId },
        ));
        fit = applied.fit;
        if (applied.selection) {
          active = applied.selection;
          const next = applied.selection;
          setSelection((current) => (sameSelection(current, next) ? current : next));
          if (!sameSelection(selectionRef.current, next)) {
            const acres = specFromResult(resolveScenario(next, { climateId, center: origin })).acres;
            handleRef.current?.flyTo(origin, zoomForFootprint(origin[1], acres));
          }
        }
      }
      setReport(buildReport({
        spec: specFromResult(resolveScenario(active, { climateId, center: origin })),
        center: origin,
        rotationDeg: rotationRef.current,
        lineFeatures,
        subFeatures,
        plants: plantsRef.current,
        dataCenters: dcsRef.current,
        lineSource: hits.lines.length ? 'power-tiles' : fallbackLines.current.length ? 'partial-extract' : 'none',
        subSource: hits.subs.length ? 'power-tiles' : fallbackSubs.current.length ? 'geojson' : 'none',
        dataAsOf: asOf,
        fit,
      }));
      setBusy(false);
    });
    return () => { dead = true; };
  }, [settle, selection, mode, asOf, mapData]);

  useEffect(() => {
    setReport((prev) => (prev && prev.rotationDeg !== rotation ? { ...prev, rotationDeg: rotation } : prev));
  }, [rotation]);

  useEffect(() => {
    const origin = centerRef.current;
    if (!origin || !handleRef.current) return;
    handleRef.current.flyTo(origin, zoomForFootprint(origin[1], specRef.current.acres));
  }, [spec.acres]);

  const place = useCallback((next: LonLat) => {
    if (specRef.current.blocked) return;
    setAnchor(next);
    setCenter(next);
    setArmed(false);
    setSaveMessage('');
    setSettle((n) => n + 1);
    if (phone) setSheet(null);
    handleRef.current?.flyTo(next, zoomForFootprint(next[1], specRef.current.acres));
  }, [phone]);

  const onDragStart = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const move = (ev: PointerEvent) => setGhost({ x: ev.clientX, y: ev.clientY });
    const up = (ev: PointerEvent) => {
      setGhost(null);
      const dropped = handleRef.current?.unprojectClient(ev.clientX, ev.clientY);
      if (dropped) place(dropped);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const nudgeBy = (dir: 'n' | 's' | 'e' | 'w') => {
    setCenter((current) => (current ? nudge(current, dir) : current));
    setSettle((n) => n + 1);
  };

  const save = () => {
    if (!report) return;
    if (saved.length >= MAX_SAVED_SITES) {
      setSaveMessage('Three sites are saved. Remove one to save another.');
      return;
    }
    const next = writeSavedSites([...saved, siteFromReport(report)]);
    setSaved(next);
    setSaveMessage('Saved in this browser.');
  };

  const focusSaved = (site: SavedSite) => {
    const restored = selectionFromSpec(site.report.spec);
    if (restored) setSelection(restored);
    setMode('size');
    setAnchor(site.report.center);
    setCenter(site.report.center);
    setRotation(site.report.rotationDeg);
    setReport(site.report);
    setSettle((n) => n + 1);
    handleRef.current?.flyTo(site.report.center, zoomForFootprint(site.report.center[1], site.report.spec.acres));
    if (phone) setSheet('report');
  };

  const editSelection = (next: ScenarioSelection) => {
    setMode('size');
    setSelection(next);
  };

  const lineNote = !report
    ? null
    : `≥ ${report.screen.minKv} kV · ${report.screen.skipped ? 'not screened' : report.screen.nearestQualifyingMiles == null ? 'none in window' : `${report.screen.nearestQualifyingMiles.toFixed(1)} mi`}`;
  const callout = center && report
    ? mapCalloutFromSpec(report.spec.outputs ? report.spec : spec, {
      line: lineNote,
      banner: report.fit ? `Voltage limit · ${formatMw(report.fit.maxGridMw)} MW grid` : null,
    })
    : null;

  const leave = async () => {
    if (via !== 'dev-bypass') await signOut(auth);
    navigate('/');
  };

  const specOpen = !phone || sheet === 'spec';
  const reportOpen = !phone || sheet === 'report';
  const savedOpen = !phone || sheet === 'saved';

  return (
    <div className={`tf-shell${phone ? ' is-phone' : ''}`}>
      <header className="tf-top">
        <div className="tf-brand">
          <img src="/tpl-seal.png" alt="" />
          <div>
            <strong>The Physical Layer</strong>
            <span>Test fit</span>
          </div>
        </div>
        <p className="tf-asof-top">{asOf.label}. Not live.</p>
        <div className="tf-top-actions">
          {via === 'dev-bypass' && <span className="tf-chip">Dev bypass</span>}
          {via !== 'dev-bypass' && <span className="tf-email">{email}</span>}
          <button type="button" onClick={leave}>{via === 'dev-bypass' ? 'Close' : 'Sign out'}</button>
        </div>
      </header>

      <TestFitMap
        mapData={mapData}
        center={center}
        acres={spec.acres}
        rotationDeg={rotation}
        highlight={report?.highlight ?? null}
        callout={callout}
        armed={armed && !spec.blocked}
        onPlace={place}
        onMove={setCenter}
        onMoveEnd={() => setSettle((n) => n + 1)}
        onReady={onReady}
      />

      {specOpen && (
        <aside className="tf-dock tf-dock-left">
          {phone && <button type="button" className="tf-close" onClick={() => setSheet(null)}>Close</button>}
          <SpecPanel
            selection={selection}
            spec={spec}
            phone={phone}
            armed={armed}
            mode={mode}
            lineNote={lineNote}
            onSelection={editSelection}
            onMode={setMode}
            onDragStart={onDragStart}
            onArm={() => { if (!spec.blocked) { setArmed(true); setSheet(null); } }}
            onPlaceCenter={() => {
              const current = handleRef.current?.getCenter();
              if (current) place(current);
            }}
            onShortcut={(spot, zoom) => {
              if (!centerRef.current) setAnchor(spot);
              handleRef.current?.flyTo(spot, zoom);
            }}
          />
          {!phone && (
            <CompareTray
              sites={saved}
              onFocus={focusSaved}
              onRemove={(id) => setSaved(writeSavedSites(saved.filter((site) => site.id !== id)))}
              onExportJson={() => exportSavedJson(saved)}
              onExportCsv={() => exportSavedCsv(saved)}
            />
          )}
        </aside>
      )}

      {reportOpen && (
        <aside className="tf-dock tf-dock-right">
          {phone && <button type="button" className="tf-close" onClick={() => setSheet(null)}>Close</button>}
          <ReportCard
            report={report}
            busy={busy}
            saveMessage={saveMessage}
            onNudge={nudgeBy}
            onRotate={(delta) => setRotation((deg) => (deg + delta + 360) % 360)}
            onSave={save}
            onExportJson={() => report && exportReportsJson([report], 'tpl-test-fit-report.json')}
            onExportCsv={() => report && exportReportsCsv([report], 'tpl-test-fit-report.csv')}
          />
        </aside>
      )}

      {phone && savedOpen && (
        <aside className="tf-dock tf-dock-right">
          <button type="button" className="tf-close" onClick={() => setSheet(null)}>Close</button>
          <CompareTray
            sites={saved}
            onFocus={focusSaved}
            onRemove={(id) => setSaved(writeSavedSites(saved.filter((site) => site.id !== id)))}
            onExportJson={() => exportSavedJson(saved)}
            onExportCsv={() => exportSavedCsv(saved)}
          />
        </aside>
      )}

      {phone && (
        <nav className="tf-phone-bar" aria-label="Test fit panels">
          <button type="button" className={sheet === 'spec' ? 'is-on' : ''} onClick={() => setSheet(sheet === 'spec' ? null : 'spec')}>Spec</button>
          <button type="button" className={sheet === 'report' ? 'is-on' : ''} onClick={() => setSheet(sheet === 'report' ? null : 'report')}>
            Report{report ? ' ·' : ''}
          </button>
          <button type="button" className={sheet === 'saved' ? 'is-on' : ''} onClick={() => setSheet(sheet === 'saved' ? null : 'saved')}>Saved</button>
        </nav>
      )}

      {ghost && (
        <div className="tf-ghost" style={{ left: ghost.x, top: ghost.y }}>
          <strong>{spec.label}</strong>
          <span>{spec.acres} acres</span>
        </div>
      )}
    </div>
  );
}
