import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClashThresholds, ClashType, Severity } from './types';

const file = join(dirname(fileURLToPath(import.meta.url)), '../../../config/clash-thresholds.json');

export function loadThresholds(): ClashThresholds {
  return JSON.parse(readFileSync(file, 'utf8')) as ClashThresholds;
}

export function severityFor(type: ClashType, magnitudeM: number, cfg: ClashThresholds): Severity {
  if (type === 'line-below-terrain' || type === 'tower-on-water') return 'high';
  if ((type === 'line-structure' || type === 'tower-in-footprint' || type === 'structure-overlap') && magnitudeM >= cfg.mediumM) {
    return magnitudeM >= cfg.highM ? 'high' : 'medium';
  }
  if (magnitudeM >= cfg.highM) return 'high';
  if (magnitudeM >= cfg.mediumM) return 'medium';
  return 'low';
}

export function rankScore(severity: Severity, magnitudeM: number): number {
  const band = severity === 'high' ? 1_000_000 : severity === 'medium' ? 1_000 : 0;
  return band + magnitudeM;
}
