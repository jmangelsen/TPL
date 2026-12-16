import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basemapBuildingFilter } from './drape';
import { solarLabelPoint, solarLabelText } from './solarLabel';

test('a solar name sits north of the panels and keeps a single MW suffix', () => {
  const ring: [number, number][] = [
    [-105.2, 40.1],
    [-105.19, 40.1],
    [-105.19, 40.12],
    [-105.2, 40.12],
    [-105.2, 40.1],
  ];
  const point = solarLabelPoint([ring]);
  assert.ok(point);
  assert.ok(point && point[1] > 40.12);
  assert.equal(solarLabelText("Jack's Solar Garden", 1), "Jack's Solar Garden 1 MW");
  assert.equal(solarLabelText("Jack's Solar Garden 1 MW", 1), "Jack's Solar Garden 1 MW");
  assert.equal(solarLabelText('Solar array', 1), '');
});

test('modeled plant sites hide basemap extrusions, and an empty view restores them', () => {
  assert.equal(basemapBuildingFilter([]), null);
  const ring: [number, number][] = [
    [-104.58, 38.208],
    [-104.576, 38.208],
    [-104.576, 38.211],
    [-104.58, 38.211],
    [-104.58, 38.208],
  ];
  const filter = basemapBuildingFilter([ring]);
  assert.ok(filter);
  assert.equal(filter[0], '!');
  const within = filter[1] as ['within', { type: string; coordinates: number[][][] }];
  assert.equal(within[0], 'within');
  assert.equal(within[1].type, 'Polygon');
  const grown = within[1].coordinates[0];
  const span = (pts: number[][]) => Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
  assert.ok(span(grown) > span(ring));
  assert.equal(grown[0][0], grown[grown.length - 1][0]);
});
