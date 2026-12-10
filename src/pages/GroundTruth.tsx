import React, { useState, useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { useNavigate, Link } from 'react-router-dom';
import * as topojson from 'topojson-client';
import { groundTruthRegions } from '../data/groundTruthRegions';
import { proposedSites } from '../data/proposedSites';
import { FeaturedBrief } from '../components/groundtruth/FeaturedBrief';
import { BasinStressMap } from '../components/groundtruth/BasinStressMap';
import { GroundTruthSubscribeForm } from '../components/GroundTruthSubscribeForm';
import './GroundTruth.css';

export const GroundTruth = () => {
  const navigate = useNavigate();
  const mapRef = useRef<SVGSVGElement>(null);
  const [selectedRegion, setSelectedRegion] = useState<any>(null);
  const [selectedSite, setSelectedSite] = useState<any>(null);

  useEffect(() => {
    if (!mapRef.current) return;

    const svg = d3.select(mapRef.current);
    svg.selectAll("*").remove(); // Clear previous rendering

    const width = 960;
    const height = 600;

    const projection = d3.geoAlbersUsa()
      .scale(2200)
      .translate([width / 2 - 200, height / 2 + 150]);

    const path = d3.geoPath().projection(projection);

    d3.json("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json").then((us: any) => {
      if (!us || !us.objects || !us.objects.states) return;
      
      const states = topojson.feature(us, us.objects.states);
      
      svg.selectAll("path.state")
        .data(states.features)
        .enter()
        .append("path")
        .attr("class", "state")
        .attr("d", path)
        .attr("fill", "#1A1510")
        .attr("stroke", "#C49A52")
        .attr("stroke-width", 0.5)
        .attr("stroke-opacity", 0.25);
    });

    const demoMarkers = [
      { type: 'circle', color: '#C4522A', label: 'CRITICAL IMPACT', lng: -96.5, lat: 43.5 },
      { type: 'circle', color: '#C49A52', label: 'ELEVATED IMPACT', lng: -93.5, lat: 42.0 },
      { type: 'circle', color: '#5C8C6B', label: 'MONITORED', lng: -90.5, lat: 41.5 },
      { type: 'diamond', color: '#6B6B6B', label: 'EARLY WARNING', lng: -87.5, lat: 41.5 },
      { type: 'diamond', color: '#8C7D52', label: 'RUMORED', lng: -85.0, lat: 42.5 },
      { type: 'diamond', color: '#C4A862', label: 'ANNOUNCED', lng: -82.0, lat: 41.0 },
      { type: 'diamond', color: '#C4823A', label: 'UNDER REVIEW', lng: -89.0, lat: 39.5 },
      { type: 'diamond', color: '#A63A2A', label: 'APPROVED', lng: -92.0, lat: 38.5 }
    ];

    // draw circles
    const circles = demoMarkers.filter(m => m.type === 'circle');
    svg.selectAll("circle.demo")
      .data(circles)
      .enter()
      .append("circle")
      .attr("class", "demo")
      .attr("cx", d => projection([d.lng, d.lat])![0])
      .attr("cy", d => projection([d.lng, d.lat])![1])
      .attr("r", 6)
      .attr("fill", d => d.color);

    // draw diamonds
    const diamonds = demoMarkers.filter(m => m.type === 'diamond');
    svg.selectAll("path.demo-diamond")
      .data(diamonds)
      .enter()
      .append("path")
      .attr("class", "demo-diamond")
      .attr("d", d3.symbol().type(d3.symbolDiamond).size(64))
      .attr("transform", d => `translate(${projection([d.lng, d.lat])![0]},${projection([d.lng, d.lat])![1]})`)
      .attr("fill", d => d.color)
      .attr("stroke", "white")
      .attr("stroke-width", 1);


  }, []);

  return (
    <div className="ground-truth-page min-h-screen">
      <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,700;0,800;1,700;1,800&family=Work+Sans:wght@300;400;500;600&display=swap" rel="stylesheet" />
      
      {/* Page Subtitle Area */}
      <header className="py-20 px-6 gt-grain-section" style={{ backgroundColor: 'var(--gt-surface-warm)' }}>
        <div className="max-w-7xl mx-auto text-center">
          <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-accent)] mb-4 block">MUNICIPAL ACCOUNTABILITY</span>
          <h1 className="text-5xl font-bold tracking-tight mb-4" style={{ fontFamily: 'var(--gt-font-display)' }}>Ground Truth</h1>
          <p className="text-xl text-[var(--gt-text-muted)] max-w-3xl mx-auto">Operators arrive with deal teams. Communities arrive with hopes. Ground Truth gives councils, counties, and residents the data to close the gap before the vote.</p>
          <p className="text-sm text-[var(--gt-text-faint)] mt-4 italic max-w-3xl mx-auto">Every marker is a community decision in motion. Open the map to see where, who, and what's at stake.</p>
          <div className="mt-8">
            <Link to="/ground-truth/request-brief" className="inline-flex items-center justify-center px-6 py-3 bg-[var(--gt-accent)] hover:brightness-110 text-[var(--gt-bg)] text-[11px] font-bold uppercase tracking-widest transition-colors duration-200 shadow-md">
               Request a Pre-Negotiation Brief →
            </Link>
          </div>
        </div>
      </header>

      {/* Map */}
      <Link to="/ground-truth/map" className="block w-full h-[50vh] md:h-[65vh] bg-[var(--gt-bg)] cursor-pointer">
        <svg ref={mapRef} width="100%" height="100%" viewBox="0 0 960 600" preserveAspectRatio="xMidYMid meet" />
      </Link>
      
      <div className="bg-[var(--gt-bg)] border-t border-[var(--gt-border)] py-8 text-center flex flex-col items-center justify-center">
         <Link to="/ground-truth/map" className="btn-primary w-full md:w-[480px]">
           OPEN THE INTERACTIVE GROUND TRUTH MAP →
         </Link>
      </div>



      {/* Slide-out Panel (Preview) */}
      {(selectedRegion || selectedSite) && (
        <div className="fixed top-0 right-0 h-full w-full md:w-[420px] bg-[var(--gt-surface)] border-l border-[var(--gt-accent-muted)] z-50 p-8 shadow-2xl overflow-y-auto flex flex-col">
          <button onClick={() => { setSelectedRegion(null); setSelectedSite(null); }} className="absolute top-4 right-4 text-[var(--gt-text)] hover:text-[var(--gt-accent)] text-2xl">×</button>
          
          <div className="flex-grow space-y-6">
            {selectedRegion && (
              <>
                <h2 className="text-2xl font-bold text-[var(--gt-text)]" style={{ fontFamily: 'var(--gt-font-display)' }}>{selectedRegion.name}</h2>
                <span className={`status-badge ${
                  selectedRegion.status === 'CRITICAL' ? 'status-badge-critical' : 'status-badge-elevated'
                }`}>
                  {selectedRegion.status}
                </span>
                <p className="text-sm text-[var(--gt-text-muted)]">{selectedRegion.region}</p>
                <p className="text-sm text-[var(--gt-text)] leading-relaxed">{Object.values(selectedRegion.impact)[0] as string}</p>
              </>
            )}

            {selectedSite && (
              <>
                <h2 className="text-2xl font-bold text-[var(--gt-text)]" style={{ fontFamily: 'var(--gt-font-display)' }}>{selectedSite.name}</h2>
                <span className="status-badge" style={{ borderColor: selectedSite.statusColor, color: selectedSite.statusColor, background: 'transparent' }}>
                  {selectedSite.status}
                </span>
                <p className="text-sm text-[var(--gt-text-muted)]">{selectedSite.region}</p>
                <p className="text-sm text-[var(--gt-text)] leading-relaxed">{selectedSite.notes}</p>
              </>
            )}
          </div>

          <div className="mt-8 space-y-4">
            <button 
              onClick={() => navigate(`/ground-truth/${selectedRegion ? selectedRegion.slug : selectedSite.slug}`)}
              className="btn-primary w-full"
            >
              READ FULL IMPACT BRIEF →
            </button>
          </div>
        </div>
      )}

      {/* Featured Brief */}
      <FeaturedBrief visualization={<BasinStressMap />} />

      {/* Precedent Strip */}
      <section className="bg-[var(--gt-bg)] py-24 border-y border-[var(--gt-border)]">
        <div className="max-w-7xl mx-auto px-6">
          <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-text-faint)] block mb-4">PRECEDENT LIBRARY</span>
          <h2 className="text-3xl font-bold tracking-tight text-[var(--gt-text)] mb-12" style={{ fontFamily: 'var(--gt-font-display)' }}>What other communities won — and gave up</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
            <Link to="/ground-truth/precedent/loudoun" className="block bg-[var(--gt-surface)] p-6 border border-[var(--gt-border)] hover:border-[var(--gt-text-muted)] transition-colors group">
              <h3 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider mb-2">Loudoun County, VA</h3>
              <p className="text-sm text-[var(--gt-text-muted)] mb-4">Water carve-out and disclosure mandate</p>
              <span className="text-[10px] text-[var(--gt-accent)] font-bold uppercase tracking-wider group-hover:underline">View precedent →</span>
            </Link>
            
            <Link to="/ground-truth/precedent/quincy" className="block bg-[var(--gt-surface)] p-6 border border-[var(--gt-border)] hover:border-[var(--gt-text-muted)] transition-colors group">
              <h3 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider mb-2">Quincy, WA</h3>
              <p className="text-sm text-[var(--gt-text-muted)] mb-4">Noise ordinance and generator runtime caps</p>
              <span className="text-[10px] text-[var(--gt-accent)] font-bold uppercase tracking-wider group-hover:underline">View precedent →</span>
            </Link>
            
            <Link to="/ground-truth/precedent/mount-pleasant" className="block bg-[var(--gt-surface)] p-6 border border-[var(--gt-border)] hover:border-[var(--gt-text-muted)] transition-colors group">
              <h3 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider mb-2">Mount Pleasant, WI</h3>
              <p className="text-sm text-[var(--gt-text-muted)] mb-4">Tax abatement clawback and FTE verification</p>
              <span className="text-[10px] text-[var(--gt-accent)] font-bold uppercase tracking-wider group-hover:underline">View precedent →</span>
            </Link>
          </div>
          
          <Link to="/ground-truth/precedents" className="text-sm text-[var(--gt-text)] hover:text-[var(--gt-accent)] border-b border-transparent hover:border-[var(--gt-accent)] transition-colors uppercase tracking-wider font-bold">
            Browse all precedents →
          </Link>
        </div>
      </section>

      {/* Product Preview */}
      <section className="bg-[var(--gt-surface-warm)] py-24">
        <div className="max-w-4xl mx-auto px-6">
          <div className="text-center mb-12">
            <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-accent)] block mb-4">PRODUCT PREVIEW</span>
            <h2 className="text-3xl font-bold tracking-tight text-[var(--gt-text)]" style={{ fontFamily: 'var(--gt-font-display)' }}>What's in a Pre-Negotiation Brief</h2>
          </div>
          
          <div className="bg-[var(--gt-surface)] border border-[var(--gt-border)] p-8 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-2 bg-[var(--gt-accent)]" />
            <div className="space-y-6">
              <div className="flex items-start gap-4 pb-4 border-b border-[var(--gt-border)]">
                <div className="w-6 h-6 rounded flex items-center justify-center bg-[var(--gt-surface-2)] text-[var(--gt-text-faint)] text-xs font-bold leading-none shrink-0">1</div>
                <div>
                  <h4 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider">Constraint Snapshot</h4>
                  <p className="text-sm text-[var(--gt-text-muted)] mt-1">Water basin stress, grid queue depth, and ratepayer exposure for the requesting county.</p>
                </div>
              </div>
              <div className="flex items-start gap-4 pb-4 border-b border-[var(--gt-border)]">
                <div className="w-6 h-6 rounded flex items-center justify-center bg-[var(--gt-surface-2)] text-[var(--gt-text-faint)] text-xs font-bold leading-none shrink-0">2</div>
                <div>
                  <h4 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider">Comparable Deals</h4>
                  <p className="text-sm text-[var(--gt-text-muted)] mt-1">Three to five closest precedent CBAs, detailing what was successfully won and what was conceded.</p>
                </div>
              </div>
              <div className="flex items-start gap-4 pb-4 border-b border-[var(--gt-border)]">
                <div className="w-6 h-6 rounded flex items-center justify-center bg-[var(--gt-surface-2)] text-[var(--gt-text-faint)] text-xs font-bold leading-none shrink-0">3</div>
                <div>
                  <h4 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider">Recommended CBA Floor</h4>
                  <p className="text-sm text-[var(--gt-text-muted)] mt-1">Itemized baseline demands by category: water usage, power, taxes, jobs, noise, and clawback triggers.</p>
                </div>
              </div>
              <div className="flex items-start gap-4 pb-4 border-b border-[var(--gt-border)]">
                <div className="w-6 h-6 rounded flex items-center justify-center bg-[var(--gt-surface-2)] text-[var(--gt-text-faint)] text-xs font-bold leading-none shrink-0">4</div>
                <div>
                  <h4 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider">Operator Counterparty Profile</h4>
                  <p className="text-sm text-[var(--gt-text-muted)] mt-1">A focused history of the operator's track record and past negotiation behaviors at analogous sites.</p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="w-6 h-6 rounded flex items-center justify-center bg-[var(--gt-surface-2)] text-[var(--gt-text-faint)] text-xs font-bold leading-none shrink-0">5</div>
                <div>
                  <h4 className="text-sm font-bold text-[var(--gt-text)] uppercase tracking-wider">Red Flags</h4>
                  <p className="text-sm text-[var(--gt-text-muted)] mt-1">Identification of state preemption traps, specific NDA language to reject, and environmental justice (EJ) considerations.</p>
                </div>
              </div>
            </div>
          </div>
          
          <p className="text-center text-sm text-[var(--gt-text-muted)] mt-8 italic">
            Delivered within 5 business days of request. Free for municipal officials. Contact for press, research, and resident inquiries.
          </p>
        </div>
      </section>

      {/* 3-Audience CTA */}
      <section className="bg-[var(--gt-bg)] py-24 px-6 border-t border-[var(--gt-divider)]">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Card 1 */}
          <div className="bg-[var(--gt-surface)] p-8 border border-[var(--gt-border)] flex flex-col h-full relative" style={{ boxShadow: 'inset 0 0 0 1px var(--gt-accent-muted)' }}>
            <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-accent)] mb-4">FOR MUNICIPAL OFFICIALS</span>
            <h3 className="text-xl font-bold tracking-tight text-[var(--gt-text)] mb-4" style={{ fontFamily: 'var(--gt-font-display)' }}>Request a Pre-Negotiation Brief</h3>
            <p className="text-sm text-[var(--gt-text-muted)] mb-8 flex-grow leading-relaxed">County staff, commissioners, planning directors: get a custom brief on the proposed facility in your jurisdiction. Free. Confidential.</p>
            <Link to="/ground-truth/request-brief" className="btn-primary w-full text-center shrink-0">
              REQUEST BRIEF →
            </Link>
          </div>
          
          {/* Card 2 */}
          <div className="bg-[var(--gt-surface)] p-8 border border-[var(--gt-border)] flex flex-col h-full pt-10">
            <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-text-faint)] mb-4">FOR RESIDENTS</span>
            <h3 className="text-xl font-bold tracking-tight text-[var(--gt-text)] mb-4" style={{ fontFamily: 'var(--gt-font-display)' }}>Watch Your County</h3>
            <p className="text-sm text-[var(--gt-text-muted)] mb-6 leading-relaxed">We'll notify you when data center activity is identified in your area. No spam. Unsubscribe anytime.</p>
            <div className="mt-auto shrink-0 form-wrapper">
              <GroundTruthSubscribeForm source="ground-truth" tag="region-alert" />
            </div>
          </div>
          
          {/* Card 3 */}
          <div className="bg-[var(--gt-surface)] p-8 border border-[var(--gt-border)] flex flex-col h-full pt-10">
             <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--gt-text-faint)] mb-4">FOR JOURNALISTS & RESEARCHERS</span>
             <h3 className="text-xl font-bold tracking-tight text-[var(--gt-text)] mb-4" style={{ fontFamily: 'var(--gt-font-display)' }}>Press, Data & Expert Sources</h3>
             <p className="text-sm text-[var(--gt-text-muted)] mb-8 flex-grow leading-relaxed">Bulk dataset access, embargoed contact, expert sources for AI infrastructure stories.</p>
             <Link to="/contact?subject=press" className="inline-block border border-[var(--gt-border)] text-center py-3 px-6 text-[11px] font-bold uppercase tracking-widest text-[var(--gt-text)] hover:border-[var(--gt-accent)] hover:text-[var(--gt-accent)] transition-colors shrink-0">
               CONTACT TPL RESEARCH →
             </Link>
          </div>
        </div>
      </section>
    </div>
  );
};
