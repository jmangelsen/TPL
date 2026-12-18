import test from 'node:test';
import assert from 'node:assert/strict';
import { cowardinClass, ecologyCard, nlcdLabel, pickEcology, preferCover, published, readNhd, readNlcd, readNwi } from './report.ts';
import { publicEcologyUrl } from './sources.ts';

test('unpublished ecology values stay unavailable', () => {
  assert.equal(published(null), 'unavailable');
  assert.equal(published(''), 'unavailable');
  assert.equal(published('Saint Vrain Creek'), 'Saint Vrain Creek');
  assert.equal(nlcdLabel(42), 'Evergreen Forest');
  assert.equal(nlcdLabel(71), 'Grassland/Herbaceous');
  assert.equal(nlcdLabel(99), null);
  assert.equal(cowardinClass('PEM1A'), 'Palustrine emergent');
  assert.equal(cowardinClass('R2UBG'), 'Riverine unconsolidated bottom');
  assert.equal(cowardinClass('ZZ9'), null);
});

test('public payloads keep only returned fields', () => {
  const nwi = readNwi({ features: [{ attributes: { ATTRIBUTE: 'PEM1A', WETLAND_TYPE: 'Freshwater Emergent Wetland', ACRES: 1.45 } }] });
  assert.equal(nwi.type, 'Freshwater Emergent Wetland');
  assert.equal(nwi.code, 'PEM1A');
  assert.ok(nwi.acres != null && Math.abs(nwi.acres - 1.45) < 1e-6);
  const nhd = readNhd({ features: [{ attributes: { gnis_name: 'Saint Vrain Creek', ftype: 558, lengthkm: 4.34 } }] });
  assert.equal(nhd.name, 'Saint Vrain Creek');
  assert.equal(nhd.ftype, 558);
  const nlcd = readNlcd({ features: [{ properties: { PALETTE_INDEX: 42 } }] });
  assert.equal(nlcd.label, 'Evergreen Forest');
  assert.equal(readNlcd({ features: [{ properties: { Value: 95 } }] }).label, 'Emergent Herbaceous Wetlands');
  const empty = ecologyCard({ kind: 'forest', lng: -105.3, lat: 40.1, nlcd: { code: null, label: null } });
  assert.equal(empty.kind, 'ecology');
  assert.ok(empty.rows?.some((row) => row.label === 'Species population' && row.value === 'unavailable'));
  assert.ok(empty.rows?.some((row) => row.label === 'Source date' && row.value === 'unavailable'));
});

test('a click prefers the top wetland, waterway, or forest feature', () => {
  const hit = pickEcology([
    { layerId: 'tpl-landcover', properties: { class: 'grass' } },
    { layerId: 'waterway', properties: { class: 'river', name: 'Saint Vrain Creek' } },
    { layerId: 'tpl-landcover', properties: { class: 'wood' } },
  ]);
  assert.equal(hit?.kind, 'waterway');
  const wood = pickEcology([{ layerId: 'tpl-landcover', properties: { class: 'wood' } }]);
  assert.equal(wood?.kind, 'forest');
  const wet = pickEcology([{ layerId: 'tpl-nwi', properties: { WETLAND_TYPE: 'Freshwater Emergent Wetland' } }]);
  assert.equal(wet?.kind, 'wetland');
});

test('a waterway takes the NHD name when that service answers, and a miss does not invent one', () => {
  const waiting = ecologyCard({
    kind: 'waterway',
    lng: -105.1271,
    lat: 40.1639,
    mappedName: 'Saint Vrain River',
    mappedClass: 'river',
    mappedSource: 'OpenStreetMap',
    pending: true,
  });
  assert.equal(waiting.title, 'Waterway');
  assert.equal(waiting.rows?.find((row) => row.label === 'Name')?.value, 'Loading');
  assert.equal(waiting.rows?.find((row) => row.label === 'NLCD class')?.value, 'Loading');
  const named = ecologyCard({
    kind: 'waterway',
    lng: -105.1271,
    lat: 40.1639,
    mappedName: 'Saint Vrain River',
    mappedClass: 'river',
    mappedSource: 'OpenStreetMap',
    nhd: { name: 'Saint Vrain Creek', ftype: 558, lengthKm: 4.34 },
    nlcd: null,
  });
  assert.equal(named.title, 'Saint Vrain Creek');
  assert.equal(named.rows?.find((row) => row.label === 'Source')?.value, 'USGS National Hydrography Dataset');
  assert.equal(named.rows?.find((row) => row.label === 'NLCD class')?.value, 'unavailable');
  assert.equal(named.properties?.needsRetry, true);
  const answered = ecologyCard({
    kind: 'waterway',
    lng: -105.1271,
    lat: 40.1639,
    mappedName: 'Saint Vrain River',
    mappedClass: 'river',
    mappedSource: 'OpenStreetMap',
    nhd: { name: 'Saint Vrain Creek', ftype: 558, lengthKm: 4.34 },
    nlcd: { code: 95, label: 'Emergent Herbaceous Wetlands' },
  });
  assert.equal(answered.title, 'Saint Vrain Creek');
  assert.equal(answered.headline, undefined);
  assert.equal(answered.rows?.find((row) => row.label === 'NLCD class')?.value, 'Emergent Herbaceous Wetlands');
  assert.equal(answered.rows?.find((row) => row.label === 'Habitat population')?.value, 'unavailable');
  assert.equal(answered.properties?.needsRetry, false);
  const forest = ecologyCard({
    kind: 'forest',
    lng: -105.31,
    lat: 40.03,
    mappedClass: 'wood',
    mappedSource: 'OpenStreetMap',
    nlcd: { code: 42, label: 'Evergreen Forest' },
  });
  assert.equal(forest.title, 'Forest');
  assert.equal(forest.headline, undefined);
  assert.equal(forest.rows?.find((row) => row.label === 'NLCD class')?.value, 'Evergreen Forest');
  assert.equal(forest.rows?.find((row) => row.label === 'NLCD code')?.value, '42');
  assert.equal(forest.rows?.find((row) => row.label === 'Species population')?.value, 'unavailable');
  const missed = ecologyCard({
    kind: 'waterway',
    lng: -105.1271,
    lat: 40.1639,
    mappedName: 'Saint Vrain River',
    mappedSource: 'OpenStreetMap',
    nhd: null,
    nlcd: null,
  });
  assert.equal(missed.title, 'Saint Vrain River');
  assert.equal(missed.rows?.find((row) => row.label === 'NLCD source')?.value, 'unavailable');
  assert.equal(missed.properties?.needsRetry, true);
  const cover = preferCover('waterway', [
    { code: 22, label: 'Developed, Low Intensity' },
    { code: 95, label: 'Emergent Herbaceous Wetlands' },
  ]);
  assert.equal(cover?.code, 95);
  assert.notEqual(missed.title, 'Saint Vrain Creek');
});

test('ecology urls stay on the public services', () => {
  assert.ok(publicEcologyUrl('nwi', -105.1, 40.16).startsWith('https://fwspublicservices.wim.usgs.gov/'));
  assert.ok(publicEcologyUrl('nhd', -105.1, 40.16).includes('hydro.nationalmap.gov'));
  assert.ok(publicEcologyUrl('nlcd', -105.1, 40.16).includes('NLCD_2021_Land_Cover_L48'));
  assert.ok(publicEcologyUrl('nwi', -105.1, 40.16).includes('-105.1,40.16'));
});
