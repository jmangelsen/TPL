import React, { useEffect, useState } from 'react';
import { Layers, Activity, FileText, Globe, SlidersHorizontal, ChevronDown, ChevronRight, X } from 'lucide-react';
import { announceLegendSheet, isPhonePanel, PhoneLauncher, PhoneSheetBackdrop, PhoneSheetBar, useCloseForCardSheet, usePhonePanel } from './phonePanel';

export type LayerVisibility = {
  OPERATIONAL: boolean;
  BUILDING: boolean;
  APPROVED: boolean;
  UNDER_REVIEW: boolean;
  ANNOUNCED: boolean;
  RUMORED: boolean;
  EARLY_WARNING: boolean;
  
  IMPACT_CRITICAL: boolean;
  IMPACT_ELEVATED: boolean;
  IMPACT_MONITORED: boolean;

  CBA_NONE: boolean;
  CBA_IN_NEGOTIATION: boolean;
  CBA_SIGNED: boolean;
  CBA_COMPLIANCE_DISPUTED: boolean;
  
  TRANSMISSION: boolean;
  POWER_PLANTS: boolean;
  RIVERS: boolean;
  WATERSHED: boolean;
  PREEMPTION: boolean;
};

export type FilterState = {
  operators: string[];
  states: string[];
  capacity: string[];
  aiFocusedToggle: boolean;
};

interface PanelProps {
  layers: LayerVisibility;
  setLayers: (l: LayerVisibility | ((prev: LayerVisibility) => LayerVisibility)) => void;
  filters: FilterState;
  setFilters: (f: FilterState | ((prev: FilterState) => FilterState)) => void;
}

function Section({ title, icon, expanded, onToggle, children }: any) {
  return (
    <div className="tpl-fp-section">
      <button className="tpl-fp-section-header" onClick={onToggle}>
        <span className="tpl-fp-section-icon">{icon}</span>
        <span className="tpl-fp-section-title">{title}</span>
        <span className="tpl-fp-section-chevron">{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
      </button>
      {expanded && <div className="tpl-fp-section-body">{children}</div>}
    </div>
  );
}

function ToggleRow({ label, dot, stroke, active, onClick, sublabel }: any) {
  return (
    <button className={'tpl-fp-row ' + (active ? 'tpl-fp-row--active' : 'tpl-fp-row--muted')} onClick={onClick}>
      {(dot || stroke) && (
        <span 
          className="tpl-fp-dot" 
          style={{ 
            background: active ? (dot || '#111') : 'transparent', 
            borderColor: active ? (stroke || dot) : '#333',
            borderWidth: stroke ? '2px' : '1px',
            borderStyle: stroke && stroke.includes('dashed') ? 'dashed' : 'solid'
          }} 
        />
      )}
      <span className="tpl-fp-row-text">
        <span className="tpl-fp-row-label">{label}</span>
        {sublabel && <span className="tpl-fp-row-sub">{sublabel}</span>}
      </span>
      <span className={'tpl-fp-pill ' + (active ? 'tpl-fp-pill--on' : 'tpl-fp-pill--off')}>{active ? 'ON' : 'OFF'}</span>
    </button>
  );
}

type FacilityCounts = { loaded: number; operational: number; underCba: number };

/** Counts from the same GeoJSON the map draws. Missing file hides the strip. */
function useFacilityCounts(): FacilityCounts | null {
  const [counts, setCounts] = useState<FacilityCounts | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/data/ground-truth-facilities.geojson')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        if (cancelled) return;
        const features = Array.isArray(data?.features) ? data.features : [];
        let operational = 0;
        let underCba = 0;
        for (const feature of features) {
          const props = feature?.properties ?? {};
          if (props.status === 'operational') operational += 1;
          const cba = typeof props.cba_status === 'string' ? props.cba_status : 'none';
          if (cba && cba !== 'none') underCba += 1;
        }
        setCounts({ loaded: features.length, operational, underCba });
      })
      .catch(() => { if (!cancelled) setCounts(null); });
    return () => { cancelled = true; };
  }, []);
  return counts;
}

export function GroundTruthMapPanel({ layers, setLayers, filters, setFilters }: PanelProps) {
  const phone = usePhonePanel();
  const counts = useFacilityCounts();
  const [collapsed, setCollapsed] = useState(isPhonePanel);
  const [openSecs, setOpenSecs] = useState({ filters: false, dc: true, impact: true, cba: true, context: false });
  const toggle = (key: keyof typeof openSecs) => setOpenSecs(prev => ({ ...prev, [key]: !prev[key] }));
  const close = () => setCollapsed(true);
  useEffect(() => { if (phone) setCollapsed(true); }, [phone]);
  useCloseForCardSheet(phone && !collapsed, close);

  if (collapsed) {
    if (phone) return <PhoneLauncher onClick={() => { setCollapsed(false); announceLegendSheet(); }} />;
    return <button className="tpl-fp-fab" onClick={() => setCollapsed(false)}><SlidersHorizontal size={18} /></button>;
  }

  const toggleLayer = (k: keyof LayerVisibility) => setLayers(p => ({ ...p, [k]: !p[k] }));

  const panel = (
    <aside className={'tpl-filter-panel z-10' + (phone ? ' is-phone-sheet' : '')} style={{ pointerEvents: 'auto' }}>
      {phone && <PhoneSheetBar onClose={close} />}
      <div className="tpl-fp-header">
        <div className="tpl-fp-header-text">
          <span className="tpl-fp-header-title" style={{ fontFamily: 'var(--gt-font-display)', fontSize: '18px' }}>Ground Truth</span>
          <span className="tpl-fp-header-sub">Data Centers · Community Impact · CBA Status</span>
        </div>
        <button className="tpl-fp-close" onClick={close}><X size={14} /></button>
      </div>
      {counts && (
        <div className="tpl-fp-stats">
          <div className="tpl-fp-stat"><span className="tpl-fp-stat-value text-white">{counts.loaded}</span><span className="tpl-fp-stat-label">LOADED</span></div>
          <div className="tpl-fp-stat-divider" />
          <div className="tpl-fp-stat"><span className="tpl-fp-stat-value text-white">{counts.operational}</span><span className="tpl-fp-stat-label">OPERATIONAL</span></div>
          <div className="tpl-fp-stat-divider" />
          <div className="tpl-fp-stat"><span className={'tpl-fp-stat-value ' + (counts.underCba ? 'text-white' : 'text-[var(--gt-text-muted)]')}>{counts.underCba}</span><span className="tpl-fp-stat-label">WITH A CBA</span></div>
        </div>
      )}
      
      <div className="tpl-fp-scroll">
        <Section title="Filters" icon={<SlidersHorizontal size={13} />} expanded={openSecs.filters} onToggle={() => toggle('filters')}>
           <div className="p-4 space-y-4 text-white">
             
             <div className="space-y-1">
               <label className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">Operator</label>
               <select 
                 className="w-full bg-[var(--gt-bg)] border border-[#333] text-xs p-2 rounded-sm focus:outline-none focus:border-[var(--gt-accent)]"
                 value={filters.operators[0] || ''}
                 onChange={(e) => setFilters({ ...filters, operators: e.target.value ? [e.target.value] : [] })}
               >
                 <option value="">All operators</option>
                 <option value="Microsoft">Microsoft</option>
                 <option value="Google">Google</option>
                 <option value="Meta">Meta</option>
                 <option value="Oracle">Oracle</option>
                 <option value="AWS">AWS</option>
                 <option value="Anthropic">Anthropic</option>
               </select>
             </div>

             <div className="space-y-1">
               <label className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">State / Region</label>
               <select 
                 className="w-full bg-[var(--gt-bg)] border border-[#333] text-xs p-2 rounded-sm focus:outline-none focus:border-[var(--gt-accent)]"
                 value={filters.states[0] || ''}
                 onChange={(e) => setFilters({ ...filters, states: e.target.value ? [e.target.value] : [] })}
               >
                 <option value="">All states</option>
                 <option value="OH">Ohio</option>
                 <option value="MI">Michigan</option>
                 <option value="WI">Wisconsin</option>
                 <option value="IA">Iowa</option>
                 <option value="IL">Illinois</option>
               </select>
             </div>
             
             <div className="space-y-1">
               <label className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">Capacity</label>
               <select 
                 className="w-full bg-[var(--gt-bg)] border border-[#333] text-xs p-2 rounded-sm focus:outline-none focus:border-[var(--gt-accent)]"
                 value={filters.capacity[0] || ''}
                 onChange={(e) => setFilters({ ...filters, capacity: e.target.value ? [e.target.value] : [] })}
               >
                 <option value="">All capacities</option>
                 <option value="1000+">&gt; 1 GW</option>
                 <option value="500-1000">500 MW – 1 GW</option>
                 <option value="100-500">100 – 500 MW</option>
                 <option value="0-100">&lt; 100 MW</option>
                 <option value="unknown">Unknown</option>
               </select>
             </div>

             <label className="flex items-center gap-2 cursor-pointer text-xs font-bold pt-2 border-t border-[#333]">
               <input type="checkbox" checked={filters.aiFocusedToggle} onChange={() => setFilters({ ...filters, aiFocusedToggle: !filters.aiFocusedToggle })} className="accent-[var(--gt-accent)]" />
               AI-focused only
             </label>
           </div>
        </Section>
        
        <Section title="Data Centers" icon={<Layers size={13} />} expanded={openSecs.dc} onToggle={() => toggle('dc')}>
          <ToggleRow label="Operational" dot="#5C8C6B" active={layers.OPERATIONAL} onClick={() => toggleLayer('OPERATIONAL')} />
          <ToggleRow label="Building" dot="#C49A52" active={layers.BUILDING} onClick={() => toggleLayer('BUILDING')} />
          <ToggleRow label="Approved" dot="#A63A2A" active={layers.APPROVED} onClick={() => toggleLayer('APPROVED')} />
          <ToggleRow label="Under Review" dot="#C4823A" active={layers.UNDER_REVIEW} onClick={() => toggleLayer('UNDER_REVIEW')} />
          <ToggleRow label="Announced" dot="#C4A862" active={layers.ANNOUNCED} onClick={() => toggleLayer('ANNOUNCED')} />
          <ToggleRow label="Rumored" dot="#8C7D52" active={layers.RUMORED} onClick={() => toggleLayer('RUMORED')} />
          <ToggleRow label="Early Warning" dot="#6B6B6B" active={layers.EARLY_WARNING} onClick={() => toggleLayer('EARLY_WARNING')} />
        </Section>

        <Section title="Community Impact" icon={<Activity size={13} />} expanded={openSecs.impact} onToggle={() => toggle('impact')}>
          <ToggleRow label="Critical" dot="#C4522A" active={layers.IMPACT_CRITICAL} onClick={() => toggleLayer('IMPACT_CRITICAL')} />
          <ToggleRow label="Elevated" dot="#C49A52" active={layers.IMPACT_ELEVATED} onClick={() => toggleLayer('IMPACT_ELEVATED')} />
          <ToggleRow label="Monitored" dot="#5C8C6B" active={layers.IMPACT_MONITORED} onClick={() => toggleLayer('IMPACT_MONITORED')} />
        </Section>

        <Section title="CBA Status" icon={<FileText size={13} />} expanded={openSecs.cba} onToggle={() => toggle('cba')}>
          <ToggleRow label="No Agreement" stroke="#888" active={layers.CBA_NONE} onClick={() => toggleLayer('CBA_NONE')} />
          <ToggleRow label="In Negotiation" stroke="#C49A52 dashed" active={layers.CBA_IN_NEGOTIATION} onClick={() => toggleLayer('CBA_IN_NEGOTIATION')} />
          <ToggleRow label="Signed" stroke="#5C8C6B" active={layers.CBA_SIGNED} onClick={() => toggleLayer('CBA_SIGNED')} />
          <ToggleRow label="Compliance Disputed" stroke="#C4522A dashed" active={layers.CBA_COMPLIANCE_DISPUTED} onClick={() => toggleLayer('CBA_COMPLIANCE_DISPUTED')} />
        </Section>

        <Section title="Context" icon={<Globe size={13} />} expanded={openSecs.context} onToggle={() => toggle('context')}>
          <ToggleRow label="Transmission · 60 kV+" dot="#4A5159" active={layers.TRANSMISSION} onClick={() => toggleLayer('TRANSMISSION')} sublabel="All transmission & subtransmission" />
          <ToggleRow label="Power Plants" dot="#EC4899" active={layers.POWER_PLANTS} onClick={() => toggleLayer('POWER_PLANTS')} sublabel="All operating generation" />
          <ToggleRow label="Rivers & Lakes" dot="#3A6178" active={layers.RIVERS} onClick={() => toggleLayer('RIVERS')} sublabel="Natural Earth" />
          <ToggleRow label="Watershed stress zones" active={layers.WATERSHED} onClick={() => toggleLayer('WATERSHED')} sublabel="Coming soon" />
          <ToggleRow label="State preemption status" active={layers.PREEMPTION} onClick={() => toggleLayer('PREEMPTION')} sublabel="Coming soon" />
        </Section>
      </div>
      <div className="tpl-fp-footer flex justify-between">
        <span className="tpl-fp-footer-text text-[10px]">Data: AI Crisis Tracker · Data Center Map (planned) · TPL Research</span>
        <span className="tpl-fp-footer-badge">BETA</span>
      </div>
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
