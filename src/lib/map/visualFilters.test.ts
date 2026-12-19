import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampVisualFilter } from './visualFilters.ts';

test('visual filters stay inside their ranges', () => {
  assert.equal(clampVisualFilter('glow', 4), 1.6);
  assert.equal(clampVisualFilter('contrast', 0), 0.85);
  assert.equal(clampVisualFilter('labelScale', Number.NaN), 1);
  assert.equal(clampVisualFilter('terrainShade', 1), 1);
});

test('the right-click menu does not toggle data layers', () => {
  const src = readFileSync(new URL('../../components/map/MapContextMenu.tsx', import.meta.url), 'utf8');
  assert.equal(src.includes('onToggleLayer'), false);
  assert.equal(src.includes('onToggleTxBand'), false);
  assert.equal(src.includes('Power lines'), false);
  assert.ok(src.includes('Light glow'));
  assert.ok(src.includes('Terrain shading'));
  assert.ok(src.includes('Label density'));
});
