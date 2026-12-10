import React from 'react';

interface FeaturedBriefProps {
  visualization: React.ReactNode;
}

export function FeaturedBrief({ visualization }: FeaturedBriefProps) {
  return (
    <section className="bg-[var(--gt-surface-warm)] py-24 relative overflow-hidden gt-grain-section">
      <div className="max-w-7xl mx-auto px-6 grid md:grid-cols-2 gap-16 items-start relative z-10">
        <div className="space-y-6">
          <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-accent)]">FEATURED GROUND TRUTH BRIEF</span>
          <blockquote className="text-4xl font-serif italic text-[var(--gt-text)] leading-tight" style={{ fontFamily: 'var(--gt-font-display)' }}>
            "The land cleared. The incentives signed. Then the grid said no."
          </blockquote>
          <span className="inline-block status-badge status-badge-critical">
            MIDWEST AI CORRIDOR · STATUS: CRITICAL
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4">
            {/* Quadrant 1 */}
            <div className="bg-[var(--gt-surface)] p-5 border border-[var(--gt-border)]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--gt-text)] mb-3">The Ask</h3>
              <ul className="text-sm text-[var(--gt-text-muted)] space-y-2 list-disc pl-4 marker:text-[var(--gt-text-faint)]">
                <li><strong>$8.4B</strong> capital commitment <span className="text-[10px] text-[var(--gt-text-faint)]">(IHC, 2024)</span></li>
                <li><strong>200</strong> direct FTEs <span className="text-[10px] text-[var(--gt-text-faint)]">(State Econ Dev)</span></li>
                <li><strong>1.2 GW</strong> capacity target <span className="text-[10px] text-[var(--gt-text-faint)]">(MISO Queue)</span></li>
                <li><strong>100%</strong> 20-yr tax abatement <span className="text-[10px] text-[var(--gt-text-faint)]">(County Filing)</span></li>
              </ul>
            </div>

            {/* Quadrant 2 */}
            <div className="bg-[var(--gt-surface)] p-5 border border-[var(--gt-border)]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--gt-text)] mb-3">The Reality</h3>
              <ul className="text-sm text-[var(--gt-text-muted)] space-y-2 list-disc pl-4 marker:text-[var(--gt-text-faint)]">
                <li><strong>High</strong> basin water stress <span className="text-[10px] text-[var(--gt-text-faint)]">(TPL Atlas)</span></li>
                <li><strong>5.8 yr</strong> interconnection queue <span className="text-[10px] text-[var(--gt-text-faint)]">(PJM/MISO)</span></li>
                <li><strong>118 wk</strong> transformer lead <span className="text-[10px] text-[var(--gt-text-faint)]">(TPL Supply)</span></li>
                <li><strong>$320M</strong> ratepayer cost-shift <span className="text-[10px] text-[var(--gt-text-faint)]">(PUC Est)</span></li>
              </ul>
            </div>

            {/* Quadrant 3 */}
            <div className="bg-[var(--gt-surface)] p-5 border border-[var(--gt-border)]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--gt-text)] mb-3">The Gap</h3>
              <ul className="text-sm text-[var(--gt-text-muted)] space-y-2 list-disc pl-4 marker:text-[var(--gt-text-faint)]">
                <li>No cooling water offset terms</li>
                <li>Missing ratepayer firewall language</li>
                <li>No FTE verification or penalties</li>
                <li>No tax clawback triggers</li>
                <li>No standby generator noise caps</li>
              </ul>
            </div>

            {/* Quadrant 4 */}
            <div className="bg-[var(--gt-surface)] p-5 border border-[var(--gt-accent-muted)] border-l-4 border-l-[var(--gt-accent)]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--gt-text)] mb-3">What To Demand</h3>
              <p className="text-[10px] uppercase text-[var(--gt-text-faint)] mb-2 mt-[-4px]">Precedent terms for attorney review:</p>
              <ul className="text-sm text-[var(--gt-text-muted)] space-y-2 list-disc pl-4 marker:text-[var(--gt-accent)]">
                <li>Zero-liquid discharge (ZLD) mandate</li>
                <li>"Take-or-pay" utility upgrades</li>
                <li>Annual FTE audit & clawbacks</li>
                <li>Noise caps at property line (45 dBA)</li>
              </ul>
            </div>
          </div>

          <div className="pt-4">
            <a href="/ground-truth/midwest-ai-corridor" className="btn-primary inline-block w-full text-center">
              READ THE FULL IMPACT BRIEF →
            </a>
          </div>
        </div>
        <div className="h-full min-h-[400px] flex flex-col justify-center relative w-full">
          {visualization}
        </div>
      </div>
    </section>
  );
}
