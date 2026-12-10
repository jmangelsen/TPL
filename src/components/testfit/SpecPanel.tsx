import React from 'react';
import {
  MAP_SHORTCUTS,
  PRESETS,
  SCREENING_GAL_PER_KWH,
  clampSpecNumber,
  defaultWaterGalPerDay,
  type BuildingSpec,
  type Redundancy,
} from '../../lib/testfit/spec';

interface Props {
  spec: BuildingSpec;
  phone: boolean;
  armed: boolean;
  onSpec: (spec: BuildingSpec) => void;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onArm: () => void;
  onPlaceCenter: () => void;
  onShortcut: (center: [number, number], zoom: number) => void;
}

function withWater(spec: BuildingSpec, itMw: number, airCooled: boolean): BuildingSpec {
  return { ...spec, itMw, airCooled, waterGalPerDay: defaultWaterGalPerDay(itMw, airCooled) };
}

export function SpecPanel({ spec, phone, armed, onSpec, onDragStart, onArm, onPlaceCenter, onShortcut }: Props) {
  const edit = (patch: Partial<BuildingSpec>, resetWater = false) => {
    const next: BuildingSpec = {
      ...spec,
      ...patch,
      presetId: 'custom',
      label: 'Custom',
    };
    if (resetWater) next.waterGalPerDay = defaultWaterGalPerDay(next.itMw, next.airCooled);
    onSpec(next);
  };

  return (
    <div className="tf-panel tf-spec">
      <p className="tf-kicker">Building spec</p>
      <h2>Drop a site</h2>
      <p className="tf-kicker">Go to</p>
      <div className="tf-shortcuts">
        {MAP_SHORTCUTS.map((spot) => (
          <button key={spot.id} type="button" data-testid={`testfit-goto-${spot.id}`} onClick={() => onShortcut(spot.center, spot.zoom)}>
            {spot.label}
          </button>
        ))}
      </div>
      <div className="tf-presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.presetId}
            type="button"
            data-testid={`testfit-preset-${preset.presetId}`}
            aria-pressed={spec.presetId === preset.presetId}
            className={spec.presetId === preset.presetId ? 'is-on' : ''}
            onClick={() => onSpec({ ...preset })}
          >
            {preset.presetId === '300' ? '300 MW campus' : preset.label}
          </button>
        ))}
      </div>

      <label>
        IT load (MW)
        <input
          type="number"
          min={0.1}
          max={2000}
          step={1}
          value={spec.itMw}
          onChange={(event) => edit(withWater(spec, clampSpecNumber(Number(event.target.value), 0.1, 2000, spec.itMw), spec.airCooled), false)}
        />
      </label>
      <label>
        PUE
        <input
          type="number"
          min={1}
          max={2.5}
          step={0.01}
          value={spec.pue}
          onChange={(event) => edit({ pue: clampSpecNumber(Number(event.target.value), 1, 2.5, spec.pue) })}
        />
      </label>
      <label>
        Footprint (acres)
        <input
          type="number"
          min={1}
          max={5000}
          step={1}
          value={spec.acres}
          onChange={(event) => edit({ acres: clampSpecNumber(Number(event.target.value), 1, 5000, spec.acres) })}
        />
      </label>
      <label className="tf-check">
        <input
          type="checkbox"
          checked={spec.airCooled}
          onChange={(event) => edit(withWater(spec, spec.itMw, event.target.checked), false)}
        />
        Air-cooled (water use set to 0)
      </label>
      <label>
        Water (gal/day)
        <input
          type="number"
          min={0}
          step={1000}
          disabled={spec.airCooled}
          value={spec.waterGalPerDay}
          onChange={(event) => edit({ waterGalPerDay: clampSpecNumber(Number(event.target.value), 0, 50_000_000, spec.waterGalPerDay) })}
        />
      </label>
      <p className="tf-hint">
        Default water is {SCREENING_GAL_PER_KWH} gal per IT kWh, a screening placeholder. It resets when IT load, the preset, or the air-cooled toggle changes.
      </p>
      <label>
        Redundancy
        <select
          value={spec.redundancy}
          onChange={(event) => edit({ redundancy: event.target.value as Redundancy })}
        >
          <option value="N">N</option>
          <option value="N+1">N+1</option>
          <option value="2N">2N</option>
        </select>
      </label>

      <p className="tf-kicker tf-gap">Place it</p>
      <button
        type="button"
        className={`tf-drag-card${armed ? ' is-on' : ''}`}
        data-testid="testfit-drag-card"
        onPointerDown={(event) => {
          if (phone) {
            event.preventDefault();
            onArm();
            return;
          }
          onDragStart(event);
        }}
      >
        <strong>{spec.label}</strong>
        <span>{spec.itMw} MW IT · {spec.acres} acres · {spec.redundancy}</span>
        <em>{phone ? (armed ? 'Tap the map' : 'Tap, then tap the map') : 'Drag onto the map'}</em>
      </button>
      <button type="button" data-testid="testfit-place-center" onClick={onPlaceCenter}>
        Place at map center
      </button>

    </div>
  );
}
