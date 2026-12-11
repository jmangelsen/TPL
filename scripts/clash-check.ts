/**
 * Nationwide clash check for the states in grid3d.pmtiles, plus every campus.
 *
 *   npm run clash:check -- --states CO,TX
 *   npm run clash:check -- --states all
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { rankScore } from '../src/lib/clash/config';
import type { ClashReport } from '../src/lib/clash/runState';
import type { Clash } from '../src/lib/clash/types';

const COVERED = ['CO', 'TX', 'TN', 'MS', 'VA', 'OH'];
const root = process.cwd();
const flag = process.argv.indexOf('--states');
const raw = flag >= 0 ? process.argv[flag + 1] : 'all';
const states = !raw || raw === 'all' ? COVERED : raw.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean);
const jobs = [...states.map((state) => ['--state', state]), ['--campuses']];

try {
  await pool(jobs, 3);
} catch (err) {
  console.error('[clash]', err instanceof Error ? err.message : err);
}

const reports: ClashReport[] = [];
for (const state of [...states, 'campuses']) {
  const file = path.join(root, 'reports/clash', `${state}.json`);
  if (!existsSync(file)) {
    console.error(`[clash] missing ${file}`);
    continue;
  }
  reports.push(JSON.parse(readFileSync(file, 'utf8')) as ClashReport);
}
writeSummary(reports);
console.log('[clash] wrote reports/clash/SUMMARY.md, summary.csv, and public/data/clash/markers.geojson');

function pool(tasks: string[][], limit: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let next = 0;
    let active = 0;
    let failed = 0;
    const start = () => {
      if (next >= tasks.length && active === 0) {
        if (failed) reject(new Error(`${failed} clash jobs failed`));
        else resolve();
        return;
      }
      while (active < limit && next < tasks.length) {
        const args = tasks[next];
        next += 1;
        active += 1;
        const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/clash-state.ts', ...args], { stdio: 'inherit', cwd: root });
        child.on('exit', (code) => {
          active -= 1;
          if (code !== 0) {
            failed += 1;
            console.error(`[clash] job ${args.join(' ')} exited ${code}`);
          }
          start();
        });
      }
    };
    start();
  });
}

function writeSummary(reports: ClashReport[]): void {
  const dir = path.join(root, 'reports/clash');
  mkdirSync(dir, { recursive: true });
  const types = new Set<string>();
  for (const report of reports) for (const key of Object.keys(report.counts)) types.add(key);
  const typeList = [...types].sort();
  const lines = ['state,type,severity,magnitude_m,lat,lon,asset_ids,link,detail'];
  const ranked: Clash[] = [];
  const seen = new Set<string>();
  for (const report of reports) {
    for (const clash of report.clashes) {
      const key = `${clash.type}|${clash.assetIds.join('+')}|${clash.lat.toFixed(4)}|${clash.lon.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ranked.push(clash);
      lines.push([
        clash.state,
        clash.type,
        clash.severity,
        clash.magnitudeM,
        clash.lat,
        clash.lon,
        `"${clash.assetIds.join(' ')}"`,
        clash.link,
        `"${clash.detail.replaceAll('"', "'")}"`,
      ].join(','));
    }
  }
  ranked.sort((a, b) => rankScore(b.severity, b.magnitudeM) - rankScore(a.severity, a.magnitudeM));
  writeFileSync(path.join(dir, 'summary.csv'), lines.join('\n') + '\n');

  const md: string[] = ['# Clash detection', '', `Generated ${new Date().toISOString()}.`, ''];
  md.push('Magnitudes are meters (square meters for footprint overlap). Counts include every clash. Each JSON file keeps the worst 4,000.');
  md.push('');
  md.push('| State | Total | ' + typeList.join(' | ') + ' |');
  md.push('| --- | ---: | ' + typeList.map(() => '---:').join(' | ') + ' |');
  for (const report of reports) {
    const cells = typeList.map((type) => String(report.counts[type] || 0));
    md.push(`| ${report.state} | ${report.total} | ${cells.join(' | ')} |`);
  }
  md.push('', '## Notes', '');
  for (const report of reports) {
    for (const note of report.notes) md.push(`- ${report.state}: ${note}`);
  }
  md.push('', '## Worst 25', '');
  for (const clash of ranked.slice(0, 25)) {
    md.push(`- **${clash.severity}** ${clash.type} ${clash.magnitudeM} m at ${clash.lat}, ${clash.lon} (${clash.state}) ${clash.assetIds.join(', ')} — ${clash.detail} — ${clash.link}`);
  }
  writeFileSync(path.join(dir, 'SUMMARY.md'), md.join('\n') + '\n');

  const markerDir = path.join(root, 'public/data/clash');
  mkdirSync(markerDir, { recursive: true });
  const features = ranked.slice(0, 500).map((clash) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [clash.lon, clash.lat] },
    properties: {
      type: clash.type,
      severity: clash.severity,
      magnitudeM: clash.magnitudeM,
      link: clash.link,
      detail: clash.detail,
      state: clash.state,
      assetIds: clash.assetIds.join(' '),
    },
  }));
  writeFileSync(path.join(markerDir, 'markers.geojson'), JSON.stringify({ type: 'FeatureCollection', features }));
}
