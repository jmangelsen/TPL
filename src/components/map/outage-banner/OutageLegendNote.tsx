import './outageBanner.css';

/** Legend key for the two outage-line styles. Static, so it does not depend on a live feed. */
export function OutageLegendNote() {
  return (
    <section className="tpl-legend-sec tpl-outage-legend" aria-label="Grid event lines">
      <div className="tpl-outage-legend-h">Grid events</div>
      <div className="tpl-outage-legend-row">
        <span className="tpl-outage-legend-swatch is-affected" />
        <span>
          <span className="tpl-legend-name">In affected area</span>
          <span className="tpl-outage-legend-sub">Line crosses the event polygon. The feed counts customers by area and does not name this line.</span>
        </span>
      </div>
      <div className="tpl-outage-legend-row">
        <span className="tpl-outage-legend-swatch is-reported" />
        <span>
          <span className="tpl-legend-name">Reported out</span>
          <span className="tpl-outage-legend-sub">The source names this line or facility.</span>
        </span>
      </div>
    </section>
  );
}
