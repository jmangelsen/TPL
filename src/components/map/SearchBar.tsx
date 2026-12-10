import { useState, useEffect, useRef, useMemo } from 'react';
import { Search, X, Zap, Factory, CircleDot, MapPin } from 'lucide-react';
import { loadNationalSearchIndex, onSearchIndex, searchFeatures, searchIndexError, searchIndexReady, type SearchResult } from '../../lib/searchIndex';
import { PLANT_TECH_COLORS, TX_BAND_DEFS } from '../../lib/gridTheme';
import { isAddressSuggestion, type AddressSuggestion } from '../../lib/geocode/types';
import { useAddressSuggestions } from './search/useAddressSuggestions';
import { usePhonePanel } from './phonePanel';
import './search/searchPhone.css';

export type MapSearchHit = SearchResult | AddressSuggestion;

interface Props {
  onSelect: (result: MapSearchHit) => void;
  /** `sidebar` renders inside the left legend. `float` is the corner control used by the other maps. */
  variant?: 'float' | 'sidebar';
  /** When true, render nothing but keep the ⌘K listener so a collapsed legend can reopen. */
  headless?: boolean;
  /** Increment to focus the sidebar input (after the legend expands). */
  autoFocusToken?: number;
  onExpandRequest?: () => void;
  /** Address, city, and ZIP suggestions. On for the infrastructure legend; off for the other maps. */
  geocode?: boolean;
}

export function SearchBar({ onSelect, variant = 'float', headless = false, autoFocusToken = 0, onExpandRequest, geocode }: Props) {
  const geocodeOn = geocode ?? variant === 'sidebar';
  const phone = usePhonePanel();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [expanded, setExpanded] = useState(variant === 'sidebar');
  const [rev, setRev] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadNationalSearchIndex().then(() => { if (live) setRev((n) => n + 1); });
    const off = onSearchIndex(() => { if (live) setRev((n) => n + 1); });
    return () => { live = false; off(); };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 160);
    return () => clearTimeout(t);
  }, [query]);

  const results = useMemo(() => searchFeatures(debounced), [debounced, rev]);
  const places = useAddressSuggestions(query, geocodeOn);
  const flat = useMemo(
    () => [...results.plants, ...results.substations, ...results.transmission, ...places.results],
    [results, places.results]
  );

  useEffect(() => { setActiveIdx(0); }, [debounced]);

  useEffect(() => {
    if (variant !== 'sidebar' || !autoFocusToken) return;
    setExpanded(true);
    setIsOpen(true);
    const t = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(t);
  }, [autoFocusToken, variant]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        if (variant === 'float') setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [variant]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onExpandRequest?.();
        setExpanded(true);
        setIsOpen(true);
        setTimeout(() => inputRef.current?.focus(), 60);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onExpandRequest]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, Math.max(flat.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[activeIdx]) pick(flat[activeIdx]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      if (variant === 'float') setExpanded(false);
      inputRef.current?.blur();
    }
  };

  const pick = (r: MapSearchHit) => {
    onSelect(r);
    setIsOpen(false);
    if (variant === 'float') setExpanded(false);
    setQuery('');
  };

  const iconFor = (r: MapSearchHit) => {
    if (isAddressSuggestion(r)) return <MapPin size={13} />;
    if (r.type === 'plant') return <Factory size={13} />;
    if (r.type === 'substation') return <CircleDot size={13} />;
    return <Zap size={13} />;
  };

  const colorFor = (r: MapSearchHit) => {
    if (isAddressSuggestion(r)) return '#3DE8D0';
    if (r.type === 'plant') return PLANT_TECH_COLORS[r.props?.plantType] || PLANT_TECH_COLORS.Other;
    if (r.type === 'substation') return '#F4F7FA';
    const kv = Number(r.props?.VOLTAGE) || 0;
    return (TX_BAND_DEFS.find((b) => kv >= b.min && kv < b.max) || TX_BAND_DEFS[TX_BAND_DEFS.length - 1]).color;
  };

  let flatCursor = 0;
  const renderGroup = (title: string, items: MapSearchHit[]) => {
    if (items.length === 0) return null;
    const heading = variant === 'sidebar'
      ? <div className="tpl-legend-search-group">{title}</div>
      : <div style={{ padding: '4px 12px', fontSize: 10, fontWeight: 600, color: '#64748B', textTransform: 'uppercase', letterSpacing: 1, background: 'rgba(255,255,255,0.02)' }}>{title}</div>;
    return (
      <div>
        {heading}
        {items.map((r) => {
          const idx = flatCursor++;
          const active = idx === activeIdx;
          if (variant === 'sidebar') {
            return (
              <button
                key={`${r.type}-${r.id}-${idx}`}
                type="button"
                className={'tpl-legend-search-row' + (active ? ' is-active' : '')}
                onClick={() => pick(r)}
                onMouseEnter={() => setActiveIdx(idx)}
              >
                <span style={{ color: colorFor(r), flexShrink: 0 }}>{iconFor(r)}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <div className="tpl-legend-search-label">{r.label}</div>
                  {r.sublabel && <div className="tpl-legend-search-sub">{r.sublabel}</div>}
                </span>
              </button>
            );
          }
          return (
            <button
              key={`${r.type}-${r.id}-${idx}`}
              type="button"
              onClick={() => pick(r)}
              onMouseEnter={() => setActiveIdx(idx)}
              style={{
                width: '100%', textAlign: 'left', border: 'none',
                background: active ? 'rgba(59,130,246,0.15)' : 'transparent',
                padding: '8px 12px', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 10,
                color: '#E2E8F0', fontSize: 13,
              }}
            >
              <span style={{ color: colorFor(r), flexShrink: 0 }}>{iconFor(r)}</span>
              <span style={{ flex: 1, overflow: 'hidden' }}>
                <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.label}</div>
                {r.sublabel && (
                  <div style={{ fontSize: 11, color: '#94A3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.sublabel}</div>
                )}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const queryReady = query.trim().length >= 2;
  const showDropdown = (variant === 'sidebar' || expanded) && isOpen && queryReady;
  const indexNote = !searchIndexReady()
    ? (searchIndexError() ? 'Search index unavailable' : 'Loading national grid index…')
    : null;
  const placeCount = places.results.length;
  const shown = results.total + placeCount;
  const attributions = [...new Set(places.results.map((place) => place.attribution))];
  const emptyCopy = places.loading
    ? 'Looking up address…'
    : (places.note || indexNote || `No matches for "${query.trim()}"`);

  const foot = variant === 'sidebar' ? (
    <div className="tpl-legend-search-foot">
      <span>{attributions[0] || '↑↓ · enter · esc'}</span>
      <span>{shown} shown</span>
    </div>
  ) : (
    <div style={{ padding: '6px 12px', fontSize: 10, color: '#475569', borderTop: '1px solid rgba(255,255,255,0.05)', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attributions[0] || '↑↓ navigate · ↵ select · Esc close'}</span>
      <span>{shown} result{shown === 1 ? '' : 's'}</span>
    </div>
  );

  const dropdownBody = shown === 0 ? (
    <div className={variant === 'sidebar' ? 'tpl-legend-search-empty' : undefined} style={variant === 'sidebar' ? undefined : { padding: 16, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
      {emptyCopy}
    </div>
  ) : (
    <>
      {renderGroup('Power plants', results.plants)}
      {renderGroup('Substations', results.substations)}
      {renderGroup('Transmission lines', results.transmission)}
      {renderGroup('Places & addresses', places.results)}
      {places.loading && placeCount === 0 && (
        <div className={variant === 'sidebar' ? 'tpl-legend-search-empty' : undefined} style={variant === 'sidebar' ? undefined : { padding: '8px 12px', color: '#64748B', fontSize: 12 }}>
          Looking up address…
        </div>
      )}
      {foot}
    </>
  );

  if (headless) return null;

  if (variant === 'sidebar') {
    return (
      <div ref={rootRef} className="tpl-legend-search-root">
        <div className="tpl-legend-search-input">
          <Search size={13} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIsOpen(true); }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder={phone ? 'Grid, address, or ZIP' : 'Search the grid, an address, or a ZIP'}
            aria-label="Search plants, substations, lines, addresses, and ZIP codes"
          />
          {query && (
            <button type="button" onClick={() => { setQuery(''); setIsOpen(false); }} aria-label="Clear search">
              <X size={12} />
            </button>
          )}
        </div>
        {showDropdown && <div className="tpl-legend-search-pop">{dropdownBody}</div>}
      </div>
    );
  }

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => { setExpanded(true); setTimeout(() => inputRef.current?.focus(), 40); }}
        style={phone ? {
          position: 'absolute', top: 12, right: 12, zIndex: 10,
          width: 36, height: 36, background: '#0a0a0c', border: '1px solid #222',
          borderRadius: 8, color: '#fff', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        } : {
          position: 'absolute', bottom: 16, left: 230, zIndex: 10,
          width: 40, height: 40, background: '#0a0a0c', border: '1px solid #222',
          borderRadius: 8, color: '#fff', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
        }}
        title="Search infrastructure"
      >
        <Search size={18} color="#fff" />
      </button>
    );
  }

  return (
    <div ref={rootRef} style={phone
      ? { position: 'absolute', top: 12, left: 12, right: 56, zIndex: 10, width: 'auto', maxWidth: 280 }
      : { position: 'absolute', bottom: 16, left: 230, zIndex: 10, width: 380, maxWidth: 'calc(100vw - 250px)' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        background: 'rgba(11,18,32,0.95)', backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.08)',
        borderRadius: 8, padding: '8px 12px',
        boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
      }}>
        <Search size={16} color="#64748B" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setIsOpen(true); }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={phone ? 'Grid, address, or ZIP' : 'Search plants, lines, address, ZIP… (⌘K)'}
          style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', color: '#E2E8F0', fontSize: 13 }}
        />
        <button type="button" onClick={() => setExpanded(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748B' }}>
          <X size={14} />
        </button>
      </div>
      {showDropdown && (
        <div style={phone ? {
          position: 'absolute', top: '100%', left: 0, width: '100%', marginTop: 6,
          background: 'rgba(11,18,32,0.98)', backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,255,255,0.08)', borderRadius: 8,
          maxHeight: '32vh', overflowY: 'auto',
        } : {
          position: 'absolute', bottom: '100%', left: 0, width: '100%', marginBottom: 6,
          background: 'rgba(11,18,32,0.98)', backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,255,255,0.08)', borderRadius: 8,
          maxHeight: 420, overflowY: 'auto',
          boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
        }}>
          {dropdownBody}
        </div>
      )}
    </div>
  );
}
