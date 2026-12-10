import React, { useState } from 'react';
import { LINE_SEARCH_MILES, SUB_SEARCH_MILES } from '../../lib/testfit/nearest';
import { SCREEN_DISCLAIMER, SCREEN_RULES } from '../../lib/testfit/screen';
import { RULE_OF_THUMB, displayRows, formatGallons, formatMw, formatSpecOutput } from '../../lib/testfit/spec';
import type { SiteReport } from '../../lib/testfit/report';

interface Props {
  report: SiteReport | null;
  busy: boolean;
  saveMessage: string;
  onNudge: (dir: 'n' | 's' | 'e' | 'w') => void;
  onRotate: (delta: number) => void;
  onSave: () => void;
  onExportJson: () => void;
  onExportCsv: () => void;
}

function miles(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n.toFixed(1)} mi`;
}

function dcDetail(dc: SiteReport['dataCenters'][number]): string {
  if (!dc.profilePower) {
    const mw = dc.powerDrawMw != null ? ` · ${formatMw(dc.powerDrawMw)} MW` : '';
    return `${dc.type}${mw}`;
  }
  const cite = dc.profileSources
    && dc.profileSources !== 'Unknown'
    && !/^(public|src)\//.test(dc.profileSources)
    ? ` · ${dc.profileSources}`
    : '';
  return `Power: ${dc.profilePower} · ${dc.profileStatus || 'Unknown'}${cite}`;
}

export function ReportCard({ report, busy, saveMessage, onNudge, onRotate, onSave, onExportJson, onExportCsv }: Props) {
  const [rulesOpen, setRulesOpen] = useState(false);
  if (!report) {
    return (
      <div className="tf-panel tf-report" data-testid="testfit-report-empty">
        <p className="tf-kicker">Site report</p>
        <h2>No site yet</h2>
        <p className="tf-hint">Drag the building card onto the map, or place it at the map center. The report uses the static grid extract.</p>
      </div>
    );
  }

  const screenClass = report.screen.skipped ? 'is-skip' : report.screen.pass ? 'is-pass' : 'is-fail';
  const [lng, lat] = report.center;

  return (
    <div className="tf-panel tf-report" data-testid="testfit-report">
      <p className="tf-kicker">Site report</p>
      <h2>{report.spec.label}</h2>
      <p className="tf-coords">{lat.toFixed(4)}, {lng.toFixed(4)} · {report.spec.acres} acres · {report.rotationDeg}°</p>
      <p className="tf-gridmw">
        <strong>{formatMw(report.gridMw)} MW</strong>
        <span> grid · {formatMw(report.spec.itMw)} MW IT × {report.spec.pue} PUE</span>
      </p>
      {report.fit && (
        <div data-testid="testfit-fit">
          <h3>What fits here</h3>
          <p className="tf-disclaimer">{report.fit.disclaimer}</p>
          <p className="tf-hint" data-testid="testfit-fit-limit">{report.fit.limitingFactor}</p>
          <p className="tf-hint">{report.fit.appliedNote}</p>
          <ul>
            {report.fit.presets.map((preset) => (
              <li key={preset.presetId} data-testid={`testfit-fit-${preset.presetId}`}>
                <strong>{preset.label}</strong>
                <span>
                  {formatMw(preset.maxItMw)} MW IT max · default {formatMw(preset.defaultItMw)} MW {preset.defaultFits ? 'fits' : 'does not fit'} · PUE {preset.pue}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="tf-outputs" data-testid="testfit-report-outputs">
        <p className="tf-kicker">Rule of thumb</p>
        {report.spec.outputs && displayRows('panel').map((row) => (
          <div key={row.id}>
            <span>{row.label}</span>
            <strong>{formatSpecOutput(row, report.spec.outputs)}</strong>
          </div>
        ))}
        <div>
          <span>Adequate line</span>
          <strong>
            ≥ {report.screen.minKv} kV · {report.screen.skipped ? 'not screened' : report.screen.nearestQualifyingMiles == null ? 'none in window' : `${report.screen.nearestQualifyingMiles.toFixed(1)} mi`}
          </strong>
        </div>
        <p className="tf-disclaimer">{report.spec.disclaimer || RULE_OF_THUMB}</p>
      </div>
      {report.spec.issues?.map((issue) => (
        <p key={issue.id} className={`tf-issue is-${issue.level}`} data-testid={`testfit-report-issue-${issue.level}`}>
          {issue.level === 'block' ? 'Blocked. ' : 'Warning. '}{issue.message}
        </p>
      ))}
      <p className={`tf-screen ${screenClass}`} data-testid="testfit-screen">
        {busy ? 'Updating distances… ' : ''}{report.screen.headline}
      </p>
      <p className="tf-disclaimer">{SCREEN_DISCLAIMER}</p>
      <p className="tf-hint">{report.screen.detail} {report.redundancyNote}</p>
      <button type="button" className="tf-text-btn" onClick={() => setRulesOpen((open) => !open)}>
        {rulesOpen ? 'Hide voltage rules' : 'Show voltage rules'}
      </button>
      {rulesOpen && (
        <ul className="tf-rules">
          {SCREEN_RULES.map((rule) => (
            <li key={rule.minKv}>
              {rule.maxGridMw === Infinity ? 'Above 500 MW grid' : `Up to ${rule.maxGridMw} MW grid`}
              {' '}→ {rule.minKv} kV or higher within {rule.withinMiles} mi
            </li>
          ))}
        </ul>
      )}

      <div className="tf-pad" aria-label="Move or rotate the footprint">
        <button type="button" onClick={() => onNudge('n')}>N</button>
        <button type="button" onClick={() => onNudge('w')}>W</button>
        <button type="button" onClick={() => onNudge('e')}>E</button>
        <button type="button" onClick={() => onNudge('s')}>S</button>
        <button type="button" onClick={() => onRotate(-15)}>−15°</button>
        <button type="button" onClick={() => onRotate(15)}>+15°</button>
      </div>

      <h3>Nearest substations</h3>
      {report.substations.length === 0 && <p className="tf-hint">None inside {SUB_SEARCH_MILES} miles.</p>}
      <ul>
        {report.substations.map((sub) => (
          <li key={`${sub.objectId}-${sub.miles}`}>
            <strong>{sub.name}</strong>
            <span>{miles(sub.miles)} · {sub.voltageKv == null ? 'voltage not in this extract' : `${sub.voltageKv} kV`}</span>
          </li>
        ))}
      </ul>
      <p className="tf-hint">{report.subSource === 'power-tiles' ? 'From the power tiles.' : report.subSource === 'geojson' ? 'Tile query was empty, so this list uses the substation file.' : ''}</p>

      <h3>Nearest transmission lines</h3>
      <p className="tf-hint">
        {report.lineSource === 'power-tiles' && `Distances use static power tiles inside ${LINE_SEARCH_MILES} miles. Pieces of one line split across tiles are joined.`}
        {report.lineSource === 'partial-extract' && 'Tiles returned no lines. This list uses the partial transmission file, which is not the full grid.'}
        {report.lineSource === 'none' && 'No transmission geometry was available for this spot.'}
      </p>
      <ul>
        {report.lines.map((line) => (
          <li key={`${line.objectId}-${line.miles}`}>
            <strong>{line.voltageKv == null ? 'Voltage not in extract' : `${line.voltageKv} kV`}</strong>
            <span>
              {miles(line.miles)}
              {line.owner ? ` · ${line.owner}` : ''}
              {(line.pieces ?? 1) > 1 ? ` · ${line.pieces} pieces joined` : ''}
            </span>
          </li>
        ))}
      </ul>
      <h3>Nearest line by voltage</h3>
      <ul>
        {report.bands.map((band) => (
          <li key={band.minKv}>
            <strong>≥ {band.minKv} kV</strong>
            <span>{band.line ? `${miles(band.line.miles)} · ${band.line.voltageKv} kV` : 'none in window'}</span>
          </li>
        ))}
      </ul>

      <h3>Nearest plants</h3>
      <ul>
        {report.plants.map((plant) => (
          <li key={`${plant.name}-${plant.miles}`}>
            <strong>{plant.name}</strong>
            <span>{miles(plant.miles)} · {plant.fuel} · {formatMw(plant.capacityMw)} MW</span>
          </li>
        ))}
      </ul>

      <h3>Nearby data centers</h3>
      <p className="tf-hint">
        {report.dataCenters[0]?.profileNote || 'Data-center profile.'} Unsourced facts stay Unknown. Not a census and not a live feed.
      </p>
      <ul>
        {report.dataCenters.map((dc) => (
          <li key={`${dc.name}-${dc.miles}`}>
            <strong>{dc.name}</strong>
            <span>{miles(dc.miles)} · {dcDetail(dc)}</span>
          </li>
        ))}
      </ul>

      <h3>Components</h3>
      <p className="tf-hint">
        {report.spec.choices
          ? `${report.spec.coolingId} · ${report.spec.densityId} · ${report.spec.redundancy === 'block' ? 'Block-redundant' : report.spec.redundancy}. `
          : ''}
        {report.spec.airCooled ? 'Air-cooled chillers. Water use is 0.' : `${formatGallons(report.spec.waterGalPerDay)} gal/day.`}
        {report.spec.climateLabel ? ` Climate ${report.spec.climateLabel}.` : ''}
      </p>

      <div className="tf-actions">
        <button type="button" data-testid="testfit-save" onClick={onSave}>Save site</button>
        <button type="button" data-testid="testfit-export-json" onClick={onExportJson}>Export JSON</button>
        <button type="button" data-testid="testfit-export-csv" onClick={onExportCsv}>Export CSV</button>
      </div>
      {saveMessage && <p className="tf-hint">{saveMessage}</p>}
      <p className="tf-asof">{report.dataAsOf.label}. {report.dataAsOf.note}</p>
    </div>
  );
}
