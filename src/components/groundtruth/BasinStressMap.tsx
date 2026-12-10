import React from 'react';

export function BasinStressMap() {
  return (
    <div className="flex flex-col h-full w-full bg-[var(--gt-surface-2)] justify-between h-full min-h-[400px]">
      <div className="p-4 flex flex-col items-center">
        <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-accent)] mb-2">WATER BASIN STRESS · MIDWEST CORRIDOR</span>
      </div>
      <div className="flex-1 w-full mx-auto relative flex items-center justify-center p-4">
        <svg viewBox="0 0 600 500" className="w-full h-full max-h-[400px]">
          <g opacity="0.65">
            {/* Upper Mississippi (IA, IL, MN, WI) - Medium (32) - #8C7D52 */}
            <path d="M 100 150 L 250 150 L 250 350 L 100 350 Z" fill="#8C7D52" stroke="none" />
            
            {/* Lower Ohio (IL, IN, KY) - Medium (38) - #8C7D52 */}
            <path d="M 250 350 L 400 350 L 400 450 L 250 450 Z" fill="#8C7D52" stroke="none" />
            
            {/* Upper Ohio (OH, PA, WV) - Medium (41) - #8C7D52 */}
            <path d="M 400 300 L 550 300 L 550 450 L 400 450 Z" fill="#8C7D52" stroke="none" />
            
            {/* Maumee (OH, IN, MI) - High (67) - #C4823A */}
            <path d="M 350 200 L 450 200 L 450 300 L 350 300 Z" fill="#C4823A" stroke="none" />
            
            {/* Wabash (IN, IL, OH) - Medium (44) - #8C7D52 */}
            <path d="M 250 250 L 350 250 L 350 350 L 250 350 Z" fill="#8C7D52" stroke="none" />
            
            {/* White (IN) - High (51) - #C4823A */}
            <path d="M 300 280 L 350 280 L 350 330 L 300 330 Z" fill="#C4823A" stroke="none" />
            
            {/* Great Miami (OH, IN) - High (58) - #C4823A */}
            <path d="M 350 280 L 400 280 L 400 380 L 350 380 Z" fill="#C4823A" stroke="none" />
            
            {/* Saginaw (MI) - Low-Medium (23) - #4A6178 */}
            <path d="M 350 50 L 450 50 L 450 150 L 350 150 Z" fill="#4A6178" stroke="none" />
            
            {/* Lake Michigan tributaries (WI, IL, IN, MI) - Low-Medium (29) - #4A6178 */}
            <path d="M 250 50 L 350 50 L 350 250 L 250 250 Z" fill="#4A6178" stroke="none" />
            
            {/* Missouri-Mississippi (MO, IL) - Medium (36) - #8C7D52 */}
            <path d="M 50 300 L 150 300 L 150 450 L 50 450 Z" fill="#8C7D52" stroke="none" />
          </g>

          {/* State Borders */}
          <path d="M 100 50 L 100 450 M 200 50 L 200 450 M 300 50 L 300 450 M 400 50 L 400 450 M 500 50 L 500 450" stroke="#444" strokeWidth="1" fill="none" opacity="0.5" strokeDasharray="4 4" />
          <path d="M 50 150 L 550 150 M 50 250 L 550 250 M 50 350 L 550 350" stroke="#444" strokeWidth="1" fill="none" opacity="0.5" strokeDasharray="4 4" />

          {/* Facility markers & Callouts */}
          
          {/* Saline Township, MI (Oracle / Stargate Michigan) → on/near Lake Michigan or Saginaw basin */}
          <circle cx="380" cy="180" r="4" fill="white" stroke="#222" strokeWidth="1" />
          
          {/* Lebanon, IN (Meta) → on White basin */}
          <circle cx="325" cy="305" r="4" fill="white" stroke="#222" strokeWidth="1" />
          
          {/* Lordstown, OH (Stargate) → on Upper Ohio basin */}
          <circle cx="480" cy="270" r="4" fill="white" stroke="#222" strokeWidth="1" />
          
          {/* New Albany, OH (Meta Prometheus) → on Great Miami basin */}
          <circle cx="380" cy="310" r="4" fill="white" stroke="#222" strokeWidth="1" />
          
          {/* Pike County, OH (SoftBank/AEP) → on Upper Ohio basin */}
          <circle cx="430" cy="360" r="4" fill="white" stroke="#222" strokeWidth="1" />
          
          {/* Callout: Maumee basin */}
          <polyline points="405,250 500,220 520,220" fill="none" stroke="white" strokeWidth="1" opacity="0.5" />
          <text x="525" y="215" fill="var(--gt-text-muted)" fontSize="10" fontFamily="var(--gt-font-sans)">
            <tspan className="font-bold uppercase" fill="var(--gt-text)">Maumee basin</tspan>: <tspan fill="var(--gt-accent)">67%</tspan> stress
          </text>
          <text x="525" y="230" fill="var(--gt-text-muted)" fontSize="10" fontFamily="var(--gt-font-sans)">
            3 facilities sited upstream
          </text>

          {/* Callout: Great Miami basin */}
          <polyline points="380,314 420,380 430,380" fill="none" stroke="white" strokeWidth="1" opacity="0.5" />
          <text x="435" y="380" fill="var(--gt-text-muted)" fontSize="10" fontFamily="var(--gt-font-sans)">
            <tspan className="font-bold uppercase" fill="var(--gt-text)">Great Miami basin</tspan>: <tspan fill="var(--gt-accent)">58%</tspan> stress
          </text>
          <text x="435" y="395" fill="var(--gt-text-muted)" fontSize="10" fontFamily="var(--gt-font-sans)">
            Meta Prometheus drawdown projected
          </text>

        </svg>
      </div>

      <div className="p-6 pt-0 flex flex-col items-center">
        <div className="flex gap-4 items-center mb-3">
          <div className="flex items-center gap-1.5"><div className="w-2 h-2" style={{backgroundColor: '#2C4A5E'}} /> <span className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">LOW</span></div>
          <div className="flex items-center gap-1.5"><div className="w-2 h-2" style={{backgroundColor: '#4A6178'}} /> <span className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">LOW-MED</span></div>
          <div className="flex items-center gap-1.5"><div className="w-2 h-2" style={{backgroundColor: '#8C7D52'}} /> <span className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">MEDIUM</span></div>
          <div className="flex items-center gap-1.5"><div className="w-2 h-2" style={{backgroundColor: '#C4823A'}} /> <span className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">HIGH</span></div>
          <div className="flex items-center gap-1.5"><div className="w-2 h-2" style={{backgroundColor: '#C4522A'}} /> <span className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">EXTREME</span></div>
        </div>
        <p className="text-[10px] text-[var(--gt-text-faint)]">Source: WRI Aqueduct 4.0 · Basin geometries simplified · Facility locations approximate</p>
      </div>
    </div>
  );
}
