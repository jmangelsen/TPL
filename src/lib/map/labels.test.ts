import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeLabels, primaryName, showsPlanningTag } from './labels.ts';

test('a compound road name keeps the part before the semicolon', () => {
  assert.equal(primaryName('EAST COUNTY LINE ROAD;COUNTY ROAD 1'), 'EAST COUNTY LINE ROAD');
  assert.equal(primaryName('SAINT VRAIN GREENWAY'), 'SAINT VRAIN GREENWAY');
  assert.equal(primaryName('  Main St ; US 287 '), 'Main St');
  assert.equal(primaryName(null), '');
});

test('the same place name collapses to one label', () => {
  const rows = [
    { lng: -105.0877, lat: 40.1567, text: 'Wastewater plant' },
    { lng: -105.0876, lat: 40.1565, text: 'Wastewater plant' },
    { lng: -105.0921, lat: 40.1556, text: 'Wastewater plant' },
    { lng: -105.1874, lat: 40.2031, text: 'Wade Gaddis Water Treatment Plant' },
  ];
  const kept = dedupeLabels(rows);
  assert.equal(kept.filter((row) => row.text === 'Wastewater plant').length, 1);
  assert.equal(kept.length, 2);
});

test('the planning tag stays off overhead and transmission circuits', () => {
  assert.equal(showsPlanningTag({ power: 'line', voltage: '115000', location: null }), false);
  assert.equal(showsPlanningTag({ power: 'minor_line', voltage: '13000', location: 'overhead' }), false);
  assert.equal(showsPlanningTag({ power: 'cable', voltage: '230000', location: 'underground' }), false);
  assert.equal(showsPlanningTag({ power: 'cable', voltage: '115000', location: 'underground' }), false);
  assert.equal(showsPlanningTag({ power: 'cable', voltage: '13000', location: 'underground' }), true);
  assert.equal(showsPlanningTag({ power: 'minor_cable', voltage: null, location: null }), true);
  assert.equal(showsPlanningTag({ power: 'cable', voltage: null, location: 'aerial' }), false);
  assert.equal(showsPlanningTag({ power: 'fibre', voltage: null, location: 'underground' }), true);
  assert.equal(showsPlanningTag({ power: 'pipeline', voltage: null, location: null }), true);
});
