import React, { useState } from 'react';
import { TEST_FIT_CONFIG } from '../../lib/testfit/assumptions';
import { assumptionRows, selectionFromPreset, type ScenarioSelection } from '../../lib/testfit/engine';
import {
  MAP_SHORTCUTS,
  clampSpecNumber,
  displayRows,
  formatSpecOutput,
  type BuildingSpec,
} from '../../lib/testfit/spec';

interface Props {
  selection: ScenarioSelection;
  spec: BuildingSpec;
  phone: boolean;
  armed: boolean;
  mode: 'size' | 'fit';
  lineNote: string | null;
  onSelection: (selection: ScenarioSelection) => void;
  onMode: (mode: 'size' | 'fit') => void;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onArm: () => void;
  onPlaceCenter: () => void;
  onShortcut: (center: [number, number], zoom: number) => void;
}

export function SpecPanel({
  selection, spec, phone, armed, mode, lineNote, onSelection, onMode, onDragStart, onArm, onPlaceCenter, onShortcut,
}: Props) {
  const [assumptionsOpen, setAssumptionsOpen] = useState(false);
  const limits = TEST_FIT_CONFIG.limits.itMw;
  const blocked = spec.blocked;
  const rows = assumptionRows();

  return (
    <div className="tf-panel tf-spec">
      <p className="tf-kicker">Building spec</p>
      <h2>{mode === 'fit' ? 'What fits here' : 'Size a spec'}</h2>
      <div className="tf-mode" role="group" aria-label="Test fit mode">
        <button type="button" data-testid="testfit-mode-size" className={mode === 'size' ? 'is-on' : ''} aria-pressed={mode === 'size'} onClick={() => onMode('size')}>
          Size a spec
        </button>
        <button type="button" data-testid="testfit-mode-fit" className={mode === 'fit' ? 'is-on' : ''} aria-pressed={mode === 'fit'} onClick={() => onMode('fit')}>
          What fits here
        </button>
      </div>
      <p className="tf-hint">
        {mode === 'fit'
          ? 'Drop on the map. The largest preset the nearby voltage can carry is applied, and the limit is named.'
          : 'A preset fills the load and components. Swapping a component keeps the load.'}
      </p>

      <p className="tf-kicker">Go to</p>
      <div className="tf-shortcuts">
        {MAP_SHORTCUTS.map((spot) => (
          <button key={spot.id} type="button" data-testid={`testfit-goto-${spot.id}`} onClick={() => onShortcut(spot.center, spot.zoom)}>
            {spot.label}
          </button>
        ))}
      </div>

      <label>
        IT load (MW)
        <input
          type="number"
          data-testid="testfit-it-mw"
          min={limits.min}
          max={limits.max}
          step={0.5}
          value={spec.itMw}
          onChange={(event) => onSelection({
            ...selection,
            itMw: clampSpecNumber(Number(event.target.value), limits.min, limits.max, spec.itMw),
          })}
        />
      </label>

      <div className="tf-presets">
        {TEST_FIT_CONFIG.presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            data-testid={`testfit-archetype-${preset.id}`}
            aria-pressed={spec.presetId === preset.id}
            className={spec.presetId === preset.id ? 'is-on' : ''}
            onClick={() => onSelection(selectionFromPreset(preset.id))}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <p className="tf-hint">
        {TEST_FIT_CONFIG.presets.find((preset) => preset.id === spec.presetId)?.summary || 'Custom selection.'}
        {' '}Climate class: {spec.climateLabel}.
      </p>

      <div className="tf-place">
        <button
          type="button"
          className={`tf-drag-card${armed ? ' is-on' : ''}${blocked ? ' is-blocked' : ''}`}
          data-testid="testfit-drag-card"
          disabled={blocked}
          onPointerDown={(event) => {
            if (blocked) return;
            if (phone) {
              event.preventDefault();
              onArm();
              return;
            }
            onDragStart(event);
          }}
        >
          <strong>{spec.label}</strong>
          <span>{spec.itMw} MW IT · {spec.acres} acres · {spec.redundancy === 'block' ? 'Block-redundant' : spec.redundancy}</span>
          <em>{blocked ? 'This combo is blocked' : phone ? (armed ? 'Tap the map' : 'Tap, then tap the map') : mode === 'fit' ? 'Drag to ask what fits' : 'Drag onto the map'}</em>
        </button>
        <button type="button" data-testid="testfit-place-center" disabled={blocked} onClick={onPlaceCenter}>
          {mode === 'fit' ? 'Ask at map center' : 'Place at map center'}
        </button>
      </div>

      {spec.issues.map((issue) => (
        <p key={issue.id} className={`tf-issue is-${issue.level}`} data-testid={`testfit-issue-${issue.level}`} role={issue.level === 'block' ? 'alert' : 'status'}>
          {issue.level === 'block' ? 'Blocked. ' : 'Warning. '}{issue.message}
        </p>
      ))}

      <div className="tf-outputs" data-testid="testfit-outputs">
        <p className="tf-kicker">Rule of thumb</p>
        {displayRows('map').map((row) => (
          <div key={row.id}>
            <span>{row.label}</span>
            <strong>{formatSpecOutput(row, spec.outputs)}</strong>
          </div>
        ))}
        <div>
          <span>Adequate line</span>
          <strong>{lineNote || 'Drop a site'}</strong>
        </div>
        <p className="tf-disclaimer">{spec.disclaimer}</p>
      </div>

      {TEST_FIT_CONFIG.components.map((component) => (
        <label key={component.id}>
          {component.label}
          <select
            data-testid={`testfit-component-${component.id}`}
            value={selection.choices[component.id] ?? ''}
            onChange={(event) => onSelection({
              ...selection,
              choices: { ...selection.choices, [component.id]: event.target.value },
            })}
          >
            {component.options.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
          {component.hint && <span className="tf-hint">{component.hint}</span>}
        </label>
      ))}

      <button type="button" className="tf-text-btn" onClick={() => setAssumptionsOpen((open) => !open)}>
        {assumptionsOpen ? 'Hide sizing assumptions' : 'Show sizing assumptions'}
      </button>
      {assumptionsOpen && (
        <div className="tf-assumptions" data-testid="testfit-assumptions">
          {TEST_FIT_CONFIG.notes.map((note) => <p key={note} className="tf-hint">{note}</p>)}
          <ul>
            {rows.map((row) => (
              <li key={`${row.group}-${row.name}`}>
                <span>{row.group} · {row.name}</span>
                <strong>{row.value}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

    </div>
  );
}
