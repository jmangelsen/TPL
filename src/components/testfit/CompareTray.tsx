import React from 'react';
import { MAX_SAVED_SITES, type SavedSite } from '../../lib/testfit/storage';
import { formatMw } from '../../lib/testfit/spec';

interface Props {
  sites: SavedSite[];
  onFocus: (site: SavedSite) => void;
  onRemove: (id: string) => void;
  onExportJson: () => void;
  onExportCsv: () => void;
}

export function CompareTray({ sites, onFocus, onRemove, onExportJson, onExportCsv }: Props) {
  return (
    <div className="tf-compare" data-testid="testfit-compare">
      <div className="tf-compare-bar">
        <p>Saved {sites.length}/{MAX_SAVED_SITES}</p>
        <button type="button" onClick={onExportJson} disabled={!sites.length}>JSON</button>
        <button type="button" onClick={onExportCsv} disabled={!sites.length}>CSV</button>
      </div>
      {sites.length >= 2 && (
        <div className="tf-compare-table" role="table">
          <div role="row" className="tf-compare-head">
            <span>Site</span>
            <span>Grid MW</span>
            <span>Nearest sub</span>
            <span>Screen</span>
          </div>
          {sites.map((site) => {
            const sub = site.report.substations[0];
            const screen = site.report.screen;
            return (
              <button key={site.id} type="button" role="row" className="tf-compare-row" onClick={() => onFocus(site)}>
                <span>{site.report.spec.label}</span>
                <span>{formatMw(site.report.gridMw)}</span>
                <span>{sub ? `${sub.miles.toFixed(0)} mi${sub.voltageKv ? ` · ${sub.voltageKv} kV` : ''}` : '—'}</span>
                <span>{screen.skipped ? 'n/a' : screen.pass ? 'inside' : 'outside'}</span>
              </button>
            );
          })}
        </div>
      )}
      <ul className="tf-saved-list">
        {sites.map((site) => (
          <li key={site.id}>
            <button type="button" onClick={() => onFocus(site)}>{site.title}</button>
            <button type="button" onClick={() => onRemove(site.id)} aria-label={`Remove ${site.title}`}>Remove</button>
          </li>
        ))}
        {sites.length === 0 && <li className="tf-hint">Save up to three placements to compare them. They stay in this browser only.</li>}
      </ul>
    </div>
  );
}
