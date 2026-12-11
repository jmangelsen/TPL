import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { encodeMvt } from './mvt';
import { writePmtiles } from './pmtilesArchive';
import { GRID3D_TILE_ZOOM } from './tileSchema';
import { towerFeature, towerFromProps } from './tileCodec';
import type { TowerDraft } from './assemble';

test('a pmtiles archive round-trips a tower', async () => {
  const tower: TowerDraft = {
    id: 'osm-node-42',
    osmId: 42,
    lng: -105.0,
    lat: 39.75,
    power: 'tower',
    kind: 'lattice',
    heightM: 48,
    heightEstimated: true,
    voltageKv: 345,
    design: null,
    sourceDate: '2026-01-02',
  };
  const { x, y } = tileOf(tower.lng, tower.lat, GRID3D_TILE_ZOOM);
  const mvt = encodeMvt({ towers: [towerFeature(tower)] }, GRID3D_TILE_ZOOM, x, y);
  const archive = writePmtiles([{ z: GRID3D_TILE_ZOOM, x, y, bytes: mvt }], {
    name: 'test',
    description: 'round trip',
    attribution: 'test',
    vectorLayers: [{ id: 'towers', fields: { id: 'String' } }],
  });
  const source = {
    getKey: () => 'mem',
    getBytes: async (offset: number, length: number) => ({
      data: archive.buffer.slice(archive.byteOffset + offset, archive.byteOffset + offset + length),
    }),
  };
  const tiles = new PMTiles(source);
  const header = await tiles.getHeader();
  assert.equal(header.tileType, 1);
  assert.equal(header.minZoom, GRID3D_TILE_ZOOM);
  const got = await tiles.getZxy(GRID3D_TILE_ZOOM, x, y);
  assert.ok(got);
  const decoded = new VectorTile(new PbfReader(got.data));
  const layer = decoded.layers.towers;
  assert.equal(layer.length, 1);
  const feature = layer.feature(0).toGeoJSON(x, y, GRID3D_TILE_ZOOM) as {
    geometry: { coordinates: number[] };
    properties: Record<string, unknown>;
  };
  const back = towerFromProps(feature.properties, feature.geometry.coordinates[0], feature.geometry.coordinates[1]);
  assert.equal(back?.id, 'osm-node-42');
  assert.equal(back?.kind, 'lattice');
  assert.equal(back?.heightM, 48);
  assert.equal(back?.voltageKv, 345);
  assert.equal(back?.heightEstimated, true);
  assert.ok(Math.abs((back?.lng ?? 0) + 105) < 0.01);
  assert.ok(Math.abs((back?.lat ?? 0) - 39.75) < 0.01);
});

function tileOf(lng: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return { x, y };
}
