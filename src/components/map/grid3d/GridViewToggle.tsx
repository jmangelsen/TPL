export type GridView = 'analysis' | 'realistic';

/**
 * Analysis keeps the capacity columns. Realistic swaps in towers, catenary
 * wires, and plant models once the map is at zoom 13 or closer.
 */
export function GridViewToggle({
  view,
  onView,
  spin,
  onSpin,
  note,
  besidePanel = false,
}: {
  view: GridView;
  onView: (view: GridView) => void;
  spin: boolean;
  onSpin: (spin: boolean) => void;
  note: string;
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
      </div>
      {note ? <p className="tpl-grid3d-note">{note}</p> : null}
    </div>
  );
}
