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

test('a wetland under the pointer wins over a creek that is only nearby', () => {
  const map = {
    getLayer: (id: string) => (id === 'tpl-nwi' || id === 'waterway' ? {} : null),
    queryRenderedFeatures: (
      geometry: [number, number] | [[number, number], [number, number]],
      opts: { layers: string[] },
    ) => {
      const box = geometry as [[number, number], [number, number]];
      const width = Array.isArray(box[0]) ? box[1][0] - box[0][0] : 0;
      const hits = [];
      if (opts.layers.includes('tpl-nwi') && width <= 16) {
        hits.push({ layer: { id: 'tpl-nwi' }, properties: { WETLAND_TYPE: 'Freshwater Emergent Wetland' } });
      }
      if (opts.layers.includes('waterway') && width >= 32) {
        hits.push({ layer: { id: 'waterway' }, properties: { name: 'Saint Vrain Creek', class: 'stream' } });
      }
      return hits;
    },
  };
  const card = inspectEcology(map, null, 500, 455, -105.1271, 40.1639);
  assert.equal(card?.kind, 'ecology');
  assert.match(String(card?.title ?? ''), /wetland/i);
});

test('a wetland deck click opens the wetland card', () => {
  const deck = {
    pickObjects: () => [{
      layer: { id: 'tpl-place-wetland' },
      object: { ecology: 'wetland', name: 'Freshwater Emergent Wetland', source: 'OpenStreetMap' },
    }],
  };
  const card = inspectEcology(emptyMap, deck, 500, 455, -105.1271, 40.1639);
  assert.equal(card?.kind, 'ecology');
  assert.match(String(card?.title ?? ''), /wetland/i);
});

test('a generic unnamed waterway click does not open a filler card', () => {
  const deck = {
    pickObjects: () => [{
      layer: { id: 'tpl-place-waterway' },
      object: { ecology: 'waterway', name: null, source: 'OpenStreetMap' },
    }],
  };
  const card = inspectEcology(emptyMap, deck, 640, 400, -105.146, 40.2096);
  assert.equal(card, null);
});
