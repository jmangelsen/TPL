import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Layers, Zap, Server, ChevronDown, ChevronRight, PanelLeftClose, Droplets } from 'lucide-react';
import { announceLegendSheet, isPhonePanel, PhoneSheetBackdrop, PhoneSheetBar, useCloseForCardSheet, useCloseForOtherSheet, usePhonePanel } from './phonePanel';
import type { LayerVisibility, TechFilter, TxBandFilter } from './InfrastructureMap';
import { PLANT_SIZE_KEY, PLANT_TECH_COLORS, TX_BAND_DEFS } from '../../lib/gridTheme';
import { setXray, subscribeXray, XRAY_DISCLAIMER, XRAY_LEGEND, XRAY_MODE_LABEL, xrayOn } from '../../lib/map/xray';
import { CAMPUS_LANDMARK, FUEL_TYPES } from '../../lib/gridStyle';
import { OutageLegendNote } from './outage-banner/OutageLegendNote';
import { SearchBar, type MapSearchHit } from './SearchBar';
import { TplMark } from './TplMark';
import './legendSidebar.css';

const TECH_ORDER = FUEL_TYPES;

const DC_COLORS: { id: string; color: string }[] = [
  { id: 'Hyperscale', color: '#FFD166' },
  { id: 'Colo', color: '#6BE0FF' },
  { id: 'Edge', color: '#FF6BCB' },
  { id: 'IX', color: '#97A7FF' },
];

interface FilterPanelProps {
  layerVis: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  techFilter: TechFilter;
  onToggleTech: (tech: string) => void;
  txBands: TxBandFilter;
  onToggleTxBand: (band: keyof TxBandFilter) => void;
  onSearchSelect?: (result: MapSearchHit) => void;
  relief?: boolean;
  counts?: { voltage: Record<string, number>; fuel: Record<string, number> } | null;
}

function Check({ on }: { on: boolean }) {
  return <span className="tpl-legend-check" aria-hidden>{on ? <i /> : null}</span>;
}

function Row({ on, onClick, swatch, label, count }: { on: boolean; onClick: () => void; swatch: React.ReactNode; label: string; count?: number | null }) {
  return (
    <button type="button" className={'tpl-legend-row' + (on ? '' : ' is-off')} onClick={onClick} aria-pressed={on}>
      {swatch}
      <span className="tpl-legend-name">{label}</span>
      {count != null && <span className="tpl-legend-count">{count > 999 ? '999+' : count}</span>}
      <Check on={on} />
    </button>
  );
}

function Dot({ color }: { color: string }) {
  return <span className="tpl-legend-swatch tpl-legend-dot" style={{ background: color, color }} />;
}
function Line({ color }: { color: string }) {
  return <span className="tpl-legend-swatch tpl-legend-line" style={{ background: color, color }} />;
}
function Diamond({ color }: { color: string }) {
  return <span className="tpl-legend-swatch tpl-legend-diamond" style={{ background: color, color }} />;
}
function Hall({ color }: { color: string }) {
  return <span className="tpl-legend-swatch tpl-legend-hall" style={{ background: color, color }} />;
}

export function FilterPanel({ layerVis, onToggleLayer, techFilter, onToggleTech, txBands, onToggleTxBand, onSearchSelect, relief = false, counts = null }: FilterPanelProps) {
  const phone = usePhonePanel();
  const xray = useSyncExternalStore(subscribeXray, xrayOn, () => false);
  const [collapsed, setCollapsed] = useState(isPhonePanel);
  const [focusSearch, setFocusSearch] = useState(0);
  const [open, setOpen] = useState({ layers: true, voltage: true, fuel: true, dc: true });
  const toggleSec = (key: keyof typeof open) => setOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  const close = () => setCollapsed(true);
  useEffect(() => { if (phone) setCollapsed(true); }, [phone]);
  useCloseForCardSheet(phone && !collapsed, close);
  useCloseForOtherSheet(phone && !collapsed, close, 'legend');

  const expand = () => {
    setCollapsed(false);
    if (isPhonePanel()) announceLegendSheet();
  };

  const search = onSearchSelect ? (
    <SearchBar
      variant="sidebar"
      onSelect={onSearchSelect}
      autoFocusToken={focusSearch}
      onExpandRequest={() => { expand(); setFocusSearch((n) => n + 1); }}
      headless={collapsed}
    />
  ) : null;

  if (collapsed) {
    return (
      <aside className="tpl-legend-sidebar is-collapsed" aria-label="Map layers">
        <button type="button" className="tpl-legend-fab" onClick={expand} title="Show layers">
          <Layers size={16} />
          {phone && <span className="tpl-legend-fab-label">Layers</span>}
        </button>
        {search}
      </aside>
    );
  }

  const panel = (
    <aside className={'tpl-legend-sidebar' + (phone ? ' is-sheet' : '')} aria-label="Map layers" onWheel={(e) => e.stopPropagation()}>
      {phone && <PhoneSheetBar onClose={close} />}
      <div className="tpl-legend-head">
        <div>
          <TplMark />
          <div className="tpl-legend-kicker">Grid layers</div>
          <div className="tpl-legend-title">US infrastructure</div>
          <div className="tpl-legend-sub">EIA-860 · HIFLD</div>
        </div>
        <button type="button" className="tpl-legend-collapse" onClick={close} title="Hide layers" aria-label="Hide layers">
          <PanelLeftClose size={14} />
        </button>
      </div>
      {search && <div className="tpl-legend-search">{search}</div>}
      <div className="tpl-legend-scroll">
        <section className="tpl-legend-sec">
          <button type="button" className="tpl-legend-sec-h" onClick={() => toggleSec('layers')}>
            <span>Layers</span>
            {open.layers ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {open.layers && (
            <>
              <Row on={layerVis.plants} onClick={() => onToggleLayer('plants')} label="Power plants" swatch={<Dot color="#A895F7" />} />
              <Row on={layerVis.transmission} onClick={() => onToggleLayer('transmission')} label="Transmission" swatch={<Line color="#22C7C9" />} />
              <Row on={layerVis.substations} onClick={() => onToggleLayer('substations')} label="Substations" swatch={<Dot color="#F4F7FA" />} />
              <Row on={layerVis.dataCenters} onClick={() => onToggleLayer('dataCenters')} label="Data centers" swatch={<Diamond color="#7DF3FF" />} />
              <Row on={layerVis.water} onClick={() => onToggleLayer('water')} label="Rivers & lakes" swatch={<Droplets size={12} color="#3A8DB8" />} />
              <Row on={xray} onClick={() => setXray(!xray)} label={XRAY_MODE_LABEL} swatch={<Line color="#2456F0" />} />
              {xray && (
                <div className="tpl-legend-note">
                  {XRAY_LEGEND.map((item) => (
                    <div key={item.label} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <Line color={item.color} />
                      <span>{item.label}</span>
                    </div>
                  ))}
                  <p>{XRAY_DISCLAIMER}</p>
                </div>
              )}
            </>
          )}
        </section>

        <section className="tpl-legend-sec">
          <button type="button" className="tpl-legend-sec-h" onClick={() => toggleSec('voltage')}>
            <Zap size={11} />
            <span>Voltage</span>
            {open.voltage ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {open.voltage && TX_BAND_DEFS.map((band) => (
            <Row
              key={band.id}
              on={!!txBands[band.id]}
              onClick={() => onToggleTxBand(band.id)}
              label={band.label}
              count={counts?.voltage[band.id]}
              swatch={<Line color={band.color} />}
            />
          ))}
          {open.voltage && (
            <p className="tpl-legend-note">
              {relief
                ? '345 kV and above from the regional view. Lower voltages appear as you zoom in. Lines follow the terrain.'
                : '345 kV and above from the national view. 230 kV, then 100 kV, then under 100 kV appear as you zoom in.'}
            </p>
          )}
        </section>

        <section className="tpl-legend-sec">
          <button type="button" className="tpl-legend-sec-h" onClick={() => toggleSec('fuel')}>
            <span>Fuel</span>
            {open.fuel ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {open.fuel && TECH_ORDER.map((tech) => (
            <Row
              key={tech.id}
              on={techFilter[tech.id] ?? false}
              onClick={() => onToggleTech(tech.id)}
              label={tech.label}
              count={counts?.fuel[tech.id]}
              swatch={<Dot color={PLANT_TECH_COLORS[tech.id]} />}
            />
          ))}
        </section>

        <section className="tpl-legend-sec" aria-label="Plant capacity">
          <div className="tpl-legend-sec-h" style={{ cursor: 'default' }}>
            <span>Capacity, close zoom</span>
          </div>
          <div className="tpl-legend-sizekey">
            {PLANT_SIZE_KEY.map((stop) => (
              <div className="tpl-legend-sizekey-item" key={stop.mw}>
                <span
                  className="tpl-legend-sizekey-dot"
                  style={{ width: stop.radius * 2, height: stop.radius * 2 }}
                />
                <span className="tpl-legend-sizekey-label">{stop.label}</span>
              </div>
            ))}
          </div>
          <p className="tpl-legend-note">
            {relief
              ? 'Marks follow the same fuel colors in 3D. Capacity columns are optional in the terrain panel. 500 MW and up at a national zoom; smaller plants appear closer in.'
              : 'Circle area follows megawatts, up to 2,500 MW. 500 MW and up at a national zoom; smaller plants appear as you zoom in.'}
          </p>
        </section>

        <section className="tpl-legend-sec">
          <button type="button" className="tpl-legend-sec-h" onClick={() => toggleSec('dc')}>
            <Server size={11} />
            <span>Data centers</span>
            {open.dc ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {open.dc && (
            <>
              {DC_COLORS.map((dc) => (
                <div key={dc.id} className="tpl-legend-row" style={{ cursor: 'default' }}>
                  <Diamond color={dc.color} />
                  <span className="tpl-legend-name">{dc.id}</span>
                </div>
              ))}
              <div className="tpl-legend-row" style={{ cursor: 'default' }}>
                <Hall color={CAMPUS_LANDMARK.color} />
                <span className="tpl-legend-name">{CAMPUS_LANDMARK.label}</span>
              </div>
            </>
          )}
        </section>
        <OutageLegendNote />
      </div>
      {!phone && <div id="tpl-legend-live-slot" className="tpl-legend-live-slot" />}
      <div className="tpl-legend-foot">EIA · HIFLD · Natural Earth</div>
    </aside>
  );

  if (!phone) return panel;
  return (
    <>
      <PhoneSheetBackdrop onClose={close} />
      {panel}
    </>
  );
}
