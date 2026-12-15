export type GridView = 'analysis' | 'realistic';

/**
 * Analysis is the primary view: the same plant and campus models, in a matte
 * palette, with capacity columns when that overlay is on. Towers and wires
 * draw in both modes from zoom 13. Realistic keeps the fuller material colors.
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
        <button type="button" aria-pressed={view === 'analysis'} onClick={() => onView('analysis')} title="3D drawing style: matte plants, towers, and wires. The dock Analysis tab is the measure tools.">
          Analysis
        </button>
        <button type="button" aria-pressed={view === 'realistic'} onClick={() => onView('realistic')} title="The same models with the realistic material colors">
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
