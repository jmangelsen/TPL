import type { BasemapMode } from "./imagery";
import "./basemap.css";

export function BasemapToggle({ mode, onChange }: { mode: BasemapMode; onChange: (mode: BasemapMode) => void }) {
  return (
    <div className="tpl-basemap-toggle" role="group" aria-label="Basemap">
      <button type="button" aria-pressed={mode === "map"} onClick={() => onChange("map")}>Map</button>
      <button type="button" aria-pressed={mode === "satellite"} onClick={() => onChange("satellite")}>Satellite</button>
    </div>
  );
}
