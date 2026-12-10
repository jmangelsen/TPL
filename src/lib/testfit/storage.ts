import type { SiteReport } from './report';
import { reportTitle } from './report';

const KEY = 'tpl-testfit-sites-v1';
export const MAX_SAVED_SITES = 3;

export interface SavedSite {
  id: string;
  savedAt: string;
  title: string;
  report: SiteReport;
}

export function loadSavedSites(): SavedSite[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row) => row && row.report && row.id).slice(0, MAX_SAVED_SITES);
  } catch {
    return [];
  }
}

export function writeSavedSites(sites: SavedSite[]): SavedSite[] {
  const next = sites.slice(0, MAX_SAVED_SITES);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function siteFromReport(report: SiteReport): SavedSite {
  return {
    id: crypto.randomUUID(),
    savedAt: new Date().toISOString(),
    title: reportTitle(report),
    report,
  };
}
