import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUILDING_TILE_ZOOM,
  buildingTilesForView,
  childrenAtZoom,
  tileBounds,
  type TileId,
} from './buildingTiles.ts';

test('pitched horizon tiles expand to zoom 13, where buildings exist', () => {
  assert.equal(BUILDING_TILE_ZOOM, 13);
  const parent: TileId = { z: 12, x: 852, y: 1556 };
  const children = childrenAtZoom(parent, 13);
  assert.equal(children.length, 4);
  assert.ok(children.every((tile) => tile.z === 13));
  const view = tileBounds(parent);
  const wanted = buildingTilesForView([parent], view);
  assert.equal(wanted.length, 4, 'every child of an on-screen tile is fetched');
});

test('a zoom-13 tile already in the source is not fetched again', () => {
  const tile: TileId = { z: 13, x: 1704, y: 3112 };
  assert.equal(buildingTilesForView([tile], tileBounds(tile)).length, 0);
  assert.equal(buildingTilesForView([{ z: 14, x: 3408, y: 6224 }], tileBounds(tile)).length, 0);
});

test('a coarse horizon tile keeps the children that intersect the view', () => {
  const parent: TileId = { z: 11, x: 426, y: 778 };
  const all = childrenAtZoom(parent, 13);
  assert.equal(all.length, 16);
  const one = all[0];
  const wanted = buildingTilesForView([parent], tileBounds(one));
  assert.ok(wanted.some((tile) => tile.x === one.x && tile.y === one.y));
  assert.ok(wanted.length < all.length);
  assert.ok(wanted.every((tile) => tile.z === 13));
});
