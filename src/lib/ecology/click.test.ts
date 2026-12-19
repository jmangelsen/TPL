import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectEcology } from './click.ts';

const emptyMap = {
  getLayer: () => null,
  queryRenderedFeatures: () => [],
};

test('a riparian corridor click opens the creek card', () => {
  const deck = {
    pickObjects: () => [{
      layer: { id: 'tpl-place-riparian' },
      object: { ecology: 'waterway', name: 'Saint Vrain Creek', source: 'OpenStreetMap' },
    }],
  };
  const card = inspectEcology(emptyMap, deck, 640, 400, -105.1271, 40.1639);
  assert.equal(card?.kind, 'ecology');
  assert.match(String(card?.title ?? ''), /creek|waterway|Saint Vrain/i);
});

test('a wetland deck click opens the wetland card', () => {
  const deck = {
    pickObjects: () => [{
      layer: { id: 'tpl-place-wetland' },
      object: { ecology: 'wetland', name: null, source: 'OpenStreetMap' },
    }],
  };
  const card = inspectEcology(emptyMap, deck, 500, 455, -105.1271, 40.1639);
  assert.equal(card?.kind, 'ecology');
  assert.match(String(card?.title ?? ''), /wetland/i);
});
