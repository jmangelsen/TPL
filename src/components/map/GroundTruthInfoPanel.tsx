import React from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';

export function GroundTruthInfoPanel({ selection, onClose }: { selection: any; onClose: () => void }) {
  if (!selection) return null;

  return (
    <div className="absolute right-0 top-0 bottom-0 w-[400px] bg-[var(--gt-surface)] border-l border-[#333] z-20 overflow-y-auto pointer-events-auto flex flex-col shadow-2xl">
      <div className="sticky top-0 bg-[var(--gt-surface)] z-10 border-b border-[#333]">
        <button onClick={onClose} className="flex items-center gap-2 p-4 text-[var(--gt-text-muted)] hover:text-white transition-colors uppercase text-[10px] tracking-widest font-bold">
          <ArrowLeft size={14} /> Back to Layers
        </button>
      </div>

      <div className="flex-1 p-6 space-y-6">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--gt-text-muted)] mb-2 block">{selection.operator} • {selection.city}, {selection.state}</span>
          <h2 className="text-3xl font-bold text-white mb-3" style={{ fontFamily: 'var(--gt-font-display)' }}>{selection.name}</h2>
          <span className="inline-block px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded-sm border border-[#333] text-[var(--gt-text-muted)]">
            {selection.status.replace('_', ' ')}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-4 border-y border-[#333] py-4">
          <div>
            <div className="text-[10px] uppercase text-[var(--gt-text-faint)] tracking-widest mb-1">Capacity</div>
            <div className="text-sm text-white font-mono">{selection.capacity_mw ? `${selection.capacity_mw} MW` : '--'}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[var(--gt-text-faint)] tracking-widest mb-1">Investment</div>
            <div className="text-sm text-white font-mono">{selection.investment_usd ? `$${(selection.investment_usd / 1e9).toFixed(1)}B` : '--'}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[var(--gt-text-faint)] tracking-widest mb-1">Jobs</div>
            <div className="text-sm text-white font-mono">{selection.claimed_jobs || '--'}</div>
          </div>
        </div>

        <div>
          <h3 className="text-xs uppercase font-bold tracking-widest text-[#aaa] mb-2">Community Impact</h3>
          {selection.impact_tier !== 'none' ? (
             <div className="p-3 bg-[#111] border-l-2 border-[#C4522A]">
               <div className="text-sm font-bold text-white uppercase tracking-wider mb-1">{selection.impact_tier}</div>
               <div className="text-xs text-[#888]">Awaiting specific incident analysis.</div>
             </div>
          ) : (
            <div className="text-sm text-[#888]">No significant impact tracked.</div>
          )}
        </div>

        <div>
          <h3 className="text-xs uppercase font-bold tracking-widest text-[#aaa] mb-2">CBA Status</h3>
          <div className="p-3 bg-[#111] border border-[#333]">
             <div className="text-sm font-bold text-white uppercase tracking-wider mb-1">{selection.cba_status.replace('_', ' ')}</div>
             <div className="text-xs text-[#888]">No agreement filed or documented.</div>
          </div>
        </div>

        {selection.sources && (() => {
          let sources = [];
          try {
            sources = typeof selection.sources === 'string' ? JSON.parse(selection.sources) : selection.sources;
          } catch (e) {}
          if (!Array.isArray(sources) || sources.length === 0) return null;
          return (
            <div>
              <h3 className="text-xs uppercase font-bold tracking-widest text-[#aaa] mb-2">Sources</h3>
              <ul className="space-y-1">
                {sources.map((src: any, i: number) => (
                  <li key={i}>
                    <a href={src.url} className="text-xs text-[var(--gt-accent)] hover:underline flex items-center gap-1">
                      {src.label} <ExternalLink size={10} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </div>

      <div className="p-6 border-t border-[#333] space-y-4">
        <Link to={`/ground-truth/request-brief?facility=${selection.slug}`} className="block w-full py-3 bg-[var(--gt-accent)] hover:brightness-110 text-center text-black text-[10px] font-bold uppercase tracking-widest">
          Request Pre-Negotiation Brief →
        </Link>
        <Link to={`/ground-truth/facility/${selection.slug}`} className="block w-full text-center text-xs text-[var(--gt-text-muted)] hover:text-white transition-colors">
          View full facility page →
        </Link>
      </div>
    </div>
  );
}
