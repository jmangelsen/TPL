import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { markersVisible, modelsVisible } from './lod';
import { layoutHero } from './hero';
import { mwLine, substationLine, tieLine } from './popup';
import { DC3D_MODEL_ZOOM, ESTIMATED_HALL_HEIGHT_M } from './types';
import type { DcGeometryCampus } from './types';

test('twenty-five US campuses, each with a dated MW source', () => {
  assert.equal(DC3D_CAMPUSES.length, 25);
  const ids = new Set<string>();
  for (const campus of DC3D_CAMPUSES) {
    assert.equal(campus.country, 'US');
    assert.equal(ids.has(campus.id), false);
    ids.add(campus.id);
    assert.ok(campus.mw > 0, campus.id);
    assert.equal(campus.status, 'operating');
    assert.match(campus.mwSourceDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(campus.mwSourceUrl, /^https:\/\//);
    assert.match(campus.primarySourceUrl, /^https:\/\//);
    assert.ok(campus.lat >= 24 && campus.lat <= 50, campus.id);
    assert.ok(campus.lon <= -66 && campus.lon >= -125, campus.id);
    assert.equal(campus.state.length, 2);
  }
});

test('campuses are ranked by operating MW', () => {
  const mws = DC3D_CAMPUSES.map((c) => c.mw);
  const sorted = [...mws].sort((a, b) => b - a);
  assert.deepEqual(mws, sorted);
  assert.ok(mws[0] > mws[mws.length - 1]);
});

test('models start at zoom 13 in 3D and markers cover every other view', () => {
  assert.equal(DC3D_MODEL_ZOOM, 13);
  assert.equal(modelsVisible(true, 13), true);
  assert.equal(modelsVisible(true, 12.9), false);
  assert.equal(modelsVisible(false, 16), false);
  assert.equal(markersVisible(false, 4), true);
  assert.equal(markersVisible(false, 16), true);
  assert.equal(markersVisible(true, 10), true);
  assert.equal(markersVisible(true, 13), false);
});

test('estimated halls use the 12–15 m single-story height', () => {
  assert.ok(ESTIMATED_HALL_HEIGHT_M >= 12 && ESTIMATED_HALL_HEIGHT_M <= 15);
  const geometry = JSON.parse(readFileSync(new URL('../../../public/data/dc3d/geometry.json', import.meta.url), 'utf8')) as DcGeometryCampus[];
  assert.equal(geometry.length, 25);
  for (const campus of geometry) {
    assert.ok(campus.buildings.length > 0, campus.id);
    const catalog = DC3D_CAMPUSES.find((c) => c.id === campus.id);
    assert.ok(catalog);
    assert.equal(catalog.buildingCount, campus.buildings.length);
    for (const building of campus.buildings) {
      assert.ok(building.ring.length >= 4, campus.id);
      if (building.heightQuality === 'estimated' && building.source === 'osm') assert.equal(building.heightM, ESTIMATED_HALL_HEIGHT_M);
      if (building.source === 'microsoft') {
        assert.equal(building.heightQuality, 'estimated');
        assert.ok(building.heightM === ESTIMATED_HALL_HEIGHT_M || (building.heightM >= 8 && building.heightM <= 30), campus.id);
      }
      assert.ok(building.source === 'osm' || building.source === 'microsoft');
    }
    if (campus.tie.status === 'confirmed' || campus.tie.status === 'inferred') {
      assert.ok(campus.tie.path.length >= 2, campus.id);
    }
  }
  const microsoft = geometry.flatMap((campus) => campus.buildings).filter((b) => b.source === 'microsoft');
  assert.ok(microsoft.length >= 1, 'Microsoft footprints fill at least one hall OSM did not map');
});

test('rooftop cooling is illustrative and a confirmed tie is not labeled inferred', () => {
  const geometry = JSON.parse(readFileSync(new URL('../../../public/data/dc3d/geometry.json', import.meta.url), 'utf8')) as DcGeometryCampus[];
  const sample = geometry.find((g) => g.buildings.some((b) => b.areaM2 >= 1800));
  assert.ok(sample);
  const hero = layoutHero(sample);
  assert.ok(hero.cooling.some((unit) => unit.quality === 'illustrative'));
  const confirmed = DC3D_CAMPUSES.filter((c) => c.tieStatus === 'confirmed');
  const inferred = DC3D_CAMPUSES.filter((c) => c.tieStatus === 'inferred');
  assert.ok(confirmed.length + inferred.length > 0);
  for (const campus of confirmed) assert.match(tieLine(campus), /^Confirmed/);
  for (const campus of inferred) assert.match(tieLine(campus), /^Inferred/);
  const any = DC3D_CAMPUSES[0];
  assert.match(mwLine(any), /MW IT/);
  assert.ok(substationLine(any).length > 0);
});
