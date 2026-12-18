import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeLabels, PLACE_NOTE_HALO_PX, PLACE_NOTE_LIFT_M, PLACE_NOTE_MAX_WIDTH_EM, PLACE_NOTE_OFFSET, primaryName, selectPlaceLabels, showsPlanningTag, streetLabelVisible, STREET_LABEL_RANGE_M } from './labels.ts';

test('minor street names stop at 1800 m and place names do not', () => {
  assert.equal(STREET_LABEL_RANGE_M, 1800);
  assert.equal(streetLabelVisible(1799, 'road'), true);
  assert.equal(streetLabelVisible(1801, 'road'), false);
  assert.equal(streetLabelVisible(20000, 'place'), true);
});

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

test('unmapped structure labels stay off below z15 and never fill the view', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    lng: -105.2 + i * 0.02,
    lat: 40.16,
    text: 'unmapped structures',
    kind: 'unmapped',
  }));
  assert.equal(selectPlaceLabels(rows, 13.4).length, 0);
  const close = selectPlaceLabels(rows, 16);
  assert.ok(close.length > 0 && close.length <= 1);
  assert.ok(close.every((row) => row.text === 'unmapped structures'));
});

test('a substation label yields to another label that would stack on it', () => {
  const rows = [
    { lng: -105.1015, lat: 40.1672, text: 'Bowen Street', kind: 'named' },
    { lng: -105.1016, lat: 40.1673, text: 'Terry Substation', kind: 'named' },
    { lng: -105.09, lat: 40.18, text: 'Lyons Substation', kind: 'named' },
  ];
  const kept = selectPlaceLabels(rows, 13.4);
  assert.equal(kept.filter((row) => row.text === 'Terry Substation').length, 0);
  assert.equal(kept.filter((row) => row.text === 'Lyons Substation').length, 1);
  assert.equal(kept.filter((row) => row.text === 'Bowen Street').length, 1);
});

test('a substation note is offset off the conductor and stays one line', () => {
  assert.ok(PLACE_NOTE_OFFSET[1] >= 1.75);
  assert.ok(PLACE_NOTE_HALO_PX >= 3.4);
  assert.ok(PLACE_NOTE_LIFT_M >= 8);
  assert.ok(PLACE_NOTE_MAX_WIDTH_EM >= 14);
  assert.ok('Meadow Substation'.length <= PLACE_NOTE_MAX_WIDTH_EM + 2);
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
