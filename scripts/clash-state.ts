/**
 * One clash job. The parent pool spawns this once per state.
 *
 *   npx tsx scripts/clash-state.ts --state CO
 *   npx tsx scripts/clash-state.ts --campuses
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runClashJob } from '../src/lib/clash/runState';

const root = process.cwd();
const args = process.argv.slice(2);
const stateFlag = args.indexOf('--state');
const campuses = args.includes('--campuses');
const state = stateFlag >= 0 ? args[stateFlag + 1] : '';

const report = await runClashJob({ root, state, campuses });
const dir = path.join(root, 'reports/clash');
mkdirSync(dir, { recursive: true });
const name = campuses ? 'campuses' : state.toUpperCase();
writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(report));
console.log(`[clash] wrote reports/clash/${name}.json ${report.total} clashes, saved ${report.saved}`);
