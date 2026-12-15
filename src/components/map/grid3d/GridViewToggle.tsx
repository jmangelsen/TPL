export type GridView = 'analysis' | 'realistic';

/**
 * Analysis keeps the capacity columns. Towers and catenary wires draw in both
 * modes from zoom 13. Realistic adds plant, turbine, and solar models.
 */
export function GridViewToggle({
  view,
  onView,
  spin,
  onSpin,
  note,
  weather,
  onWeather,
  besidePanel = false,
}: {
  view: GridView;
  onView: (view: GridView) => void;
  spin: boolean;
  onSpin: (spin: boolean) => void;
  note: string;
  weather: boolean;
  onWeather: (on: boolean) => void;
  besidePanel?: boolean;
}) {
  return (
    <div className={'tpl-grid3d-toggle' + (besidePanel ? ' is-panel-right' : '')}>
      <div className="tpl-grid3d-modes" role="group" aria-label="3D plant and line style">
        <button type="button" aria-pressed={view === 'analysis'} onClick={() => onView('analysis')} title="Capacity columns">
          Analysis
        </button>
        <button type="button" aria-pressed={view === 'realistic'} onClick={() => onView('realistic')} title="Towers, wires, and plant models from OpenStreetMap and USGS">
          Realistic
        </button>
        {view === 'realistic' && (
          <button type="button" aria-pressed={spin} onClick={() => onSpin(!spin)} title="Spin wind turbine blades. The motion is illustrative.">
            Spin
          </button>
        )}
        <button type="button" aria-pressed={weather} onClick={() => onWeather(!weather)} title={view === 'realistic' ? 'Live weather is on in Realistic. Turn it off to keep the sky clear.' : 'Analysis stays clear. Turn weather on to show a local alert.'}>
          Weather
        </button>
      </div>
      {note ? <p className="tpl-grid3d-note">{note}</p> : null}
    </div>
  );
}
