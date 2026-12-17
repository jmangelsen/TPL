import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUILDING_TILE_ZOOM,
  boundsContain,
  buildingTilesForView,
  childrenAtZoom,
  tileBounds,
  type TileId,
} from './buildingTiles.ts';

test('building footprints are read from zoom 14, including every child of a coarser tile', () => {
  assert.equal(BUILDING_TILE_ZOOM, 14);
  const parent: TileId = { z: 12, x: 852, y: 1556 };
  const children = childrenAtZoom(parent, 14);
  assert.equal(children.length, 16);
  assert.ok(children.every((tile) => tile.z === 14));
  const wanted = buildingTilesForView([parent], tileBounds(parent));
  assert.equal(wanted.length, 16, 'every zoom-14 child of an on-screen tile is fetched');
  for (const child of children) {
    assert.ok(wanted.some((tile) => tile.x === child.x && tile.y === child.y));
  }
});

test('a loaded zoom-14 tile is not fetched again, and a zoom-13 tile does not count as coverage', () => {
  const tile: TileId = { z: 14, x: 3406, y: 6191 };
  assert.equal(buildingTilesForView([tile], tileBounds(tile)).length, 0);
  const over: TileId = { z: 15, x: tile.x * 2, y: tile.y * 2 };
  assert.equal(buildingTilesForView([over], tileBounds(tile)).length, 0);
  const coarse: TileId = { z: 13, x: 1703, y: 3095 };
  const wanted = buildingTilesForView([coarse], tileBounds(coarse));
  assert.equal(wanted.length, 4);
  assert.ok(wanted.every((row) => row.z === 14));
});

test('a coarse horizon tile keeps only the zoom-14 children that intersect the view', () => {
  const parent: TileId = { z: 11, x: 426, y: 778 };
  const all = childrenAtZoom(parent, 14);
  assert.equal(all.length, 64);
  const one = all[10];
  const wanted = buildingTilesForView([parent], tileBounds(one));
  assert.equal(wanted.length, 1);
  assert.equal(wanted[0].z, 14);
  assert.equal(wanted[0].x, one.x);
  assert.equal(wanted[0].y, one.y);
});

test('a bounds box that misses the camera is not the town', () => {
  assert.equal(boundsContain(-105.2, 40.12, -105.0, 40.22, -105.1, 40.16), true);
  assert.equal(boundsContain(-92.2, 33.0, -91.8, 33.4, -105.05, 40.55), false);
});
