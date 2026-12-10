import React from 'react';
import { Link } from 'react-router-dom';
import './GroundTruth.css';

export const StubPage = ({ title }: { title: string }) => {
  return (
    <div className="ground-truth-page min-h-screen">
      <header className="py-24 px-6 gt-grain-section" style={{ backgroundColor: 'var(--gt-surface-warm)' }}>
        <div className="max-w-7xl mx-auto flex flex-col items-center text-center space-y-6">
          <Link to="/ground-truth/map" className="text-xs font-bold uppercase tracking-widest text-[var(--gt-text-muted)] hover:text-[var(--gt-accent)]">
            ← Back to Map
          </Link>
          <h1 className="text-5xl font-bold tracking-tight" style={{ fontFamily: 'var(--gt-font-display)' }}>{title}</h1>
          <p className="text-xl text-[var(--gt-text-muted)] italic">Coming soon</p>
        </div>
      </header>
    </div>
  );
};
