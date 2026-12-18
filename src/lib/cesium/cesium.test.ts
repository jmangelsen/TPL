import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import * as Cesium from 'cesium';
import PrimitivePipeline from '@cesium/engine/Source/Scene/PrimitivePipeline.js';
import ApproximateTerrainHeights from '@cesium/engine/Source/Core/ApproximateTerrainHeights.js';
import { cesiumDegreesToMapPitch, cesiumPitchRadians, horizonSkyFraction, mapPitchToCesiumDegrees, offsetLngLat, poseToView, viewToPose } from './camera';
import { glowBucket, planRoads, USES_BILLBOARD_LAMPS, USES_INTERSECTION_DISCS, jointsFor, clipRoadLine, ROAD_DRAPE_M, ROAD_GLOW_FADE_M, roadGlowAlpha, roadPixelScale, roadWidthPx, roadFarM, buildRoadGlow, roadReloadKey, roadZoomFor, CITY_LIGHT_SOURCE, crossRoadFalloff, joinRoadContinuations, lampWave, type GlowRun } from './glow';
import {
  AMBER_CORE,
  AMBER_HALO,
  LAMP_CORE,
  LAMP_CORE_SOFT,
  LAMP_MID,
  LAMP_MID_DEEP,
  LAMP_SPILL,
  BLOOM,
  CESIUM_ION_TOKEN,
  DAY_ASPHALT,
  DAY_ASPHALT_DARK,
  DAY_ASPHALT_LIGHT,
  DAY_BLOOM_ENABLED,
  DAY_IMAGERY,
  EXAGGERATION_DEFAULT,
  MOON_LIGHT,
  NIGHT_ATMOSPHERE,
  NIGHT_EXPOSURE,
  NIGHT_GROUND,
  NIGHT_HORIZON,
  NIGHT_IMAGERY,
  NIGHT_ROOF,
  NIGHT_ROOF_DARK,
  NIGHT_ROOF_LIGHT,
  NIGHT_SKY,
  NIGHT_WALL,
  VIIRS_MAX_LEVEL,
  VIIRS_URL,
  cleanVoltage,
  clearUnlitMarble,
  farLineOpacity,
  flipImageRows,
  hdrDisplayedByte,
  hexRgb,
  linearGlobeColor,
  nightGlobeBase,
  nightLightChroma,
  NIGHT_SKY_FABRIC,
  sealViirsEdges,
  fogDensity,
  globeLighting,
  lineColor,
  marbleContinuity,
  nightGroundHaze,
  towerCrossarmM,
  towerFootprintM,
  transmissionWidthM,
  viirsAmberRgba,
  waterHex,
} from './style';
import { BUILDING_TILE_LIMIT, buildingTiles, lngLatToTile, padBoxTowardHeading, roadTileLimit, roadTileZoom, roadTilesForView, tileBounds } from './tiles';
import { appendFootprint, buildingFade, emptyMesh, triangulateRing, usableRing } from './masses';
import { createMassGeometry } from './massGeometry';
import { haversineM } from '../grid3d/geo';
import PNG from 'png-js';
import { cropHeights, decodeTerrarium, parentSample, terrariumHeight } from './terrarium';
import { paintSpill, valleySpill } from './valley';
import { acceptedWaterMains, buildXrayGeometry } from './xrayGeom';
import { PLANNING_NOTE } from '../map/labels';

const LONGMONT = { lon: -105.1015, lat: 40.1672, zoom: 13.4, pitch: 68, bearing: 270 };

test('camera links become a Cesium look-at and round-trip', () => {
  const pose = viewToPose(LONGMONT, 800);
  assert.equal(pose.targetLon, LONGMONT.lon);
  assert.equal(pose.targetLat, LONGMONT.lat);
  const framed = mapPitchToCesiumDegrees(68);
  assert.equal(pose.pitchDeg, framed);
  assert.ok(horizonSkyFraction(framed) >= 0.15 && horizonSkyFraction(framed) <= 0.2);
  assert.ok(horizonSkyFraction(mapPitchToCesiumDegrees(75)) >= 0.15);
  assert.ok(Math.abs(cesiumDegreesToMapPitch(framed) - 68) < 1e-6);
  assert.ok(Math.abs(cesiumDegreesToMapPitch(mapPitchToCesiumDegrees(75)) - 75) < 1e-6);
  assert.ok(Math.abs(cesiumPitchRadians(68) - (framed * Math.PI) / 180) < 1e-12);
  assert.equal(mapPitchToCesiumDegrees(0), -89);
  assert.equal(mapPitchToCesiumDegrees(89), -5);
  assert.equal(pose.headingDeg, 270);
  assert.ok(pose.range > 1000);
  assert.ok(pose.cameraLon > LONGMONT.lon);
  const back = poseToView(pose, 800);
  assert.ok(Math.abs(back.zoom - LONGMONT.zoom) < 0.02);
  assert.ok(Math.abs(back.pitch - LONGMONT.pitch) < 0.01);
  assert.equal(Math.round(back.bearing), 270);
});

test('terrarium decode and parent crop stay north-up', () => {
  assert.equal(terrariumHeight(128, 2, 128), 128 * 256 + 2 + 0.5 - 32768);
  const rgba = new Uint8ClampedArray([
    128, 0, 0, 255,
    128, 10, 0, 255,
    129, 0, 0, 255,
    129, 10, 0, 255,
  ]);
  const grid = decodeTerrarium(rgba, 2, 2);
  assert.equal(grid[0], terrariumHeight(128, 0, 0));
  assert.equal(grid.length, 4);
  const parent = parentSample(16, 3, 5);
  assert.equal(parent?.z, 15);
  assert.ok(parent && parent.u1 - parent.u0 === 0.5);
  const cropped = cropHeights(grid, 2, 0, 0, 1, 1, 3);
  assert.equal(cropped.length, 9);
  assert.ok(Number.isFinite(cropped[0]));
});

test('road light is draped amber, never a billboard, and rural stays dim', () => {
  assert.equal(USES_BILLBOARD_LAMPS, false);
  assert.equal(USES_INTERSECTION_DISCS, false);
  const line = [[-105.1, 40.16], [-105.09, 40.17]] as [number, number][];
  const night = planRoads([
    { cls: 'primary', name: 'Main', line, distM: 10 },
    { cls: 'track', name: 'County', line, distM: 12 },
  ], 13, 1);
  assert.equal(night.runs.length, 1);
  assert.equal(night.runs[0].bucket, 'arterial');
  assert.equal(night.runs[0].core, AMBER_CORE);
  const streets = planRoads([
    { cls: 'primary', name: 'Main', line, distM: 10 },
    { cls: 'tertiary', name: 'Hover', line, distM: 20 },
    { cls: 'residential', name: 'Oak', line, distM: 30 },
    { cls: 'track', name: 'County', line, distM: 40 },
  ], 13.4, 1);
  const tertiary = streets.runs.find((run) => run.bucket === 'neighborhood' && run.corePx < night.runs[0].corePx);
  assert.equal(glowBucket('tertiary'), 'neighborhood');
  assert.equal(glowBucket('residential'), 'neighborhood');
  assert.equal(streets.runs.filter((run) => run.bucket === 'neighborhood').length, 2);
  if (!tertiary) throw new Error('neighborhood glow missing');
  assert.ok(tertiary.coreAlpha >= 0.35 && tertiary.coreAlpha <= 0.5);
  assert.ok(tertiary.corePx < night.runs[0].corePx);
  assert.equal(planRoads([{ cls: 'residential', name: 'Oak', line, distM: 1 }], 12.9, 1).runs.length, 1);
  assert.equal(planRoads([{ cls: 'tertiary', name: 'Hover', line, distM: 1 }], 11.7, 1).runs.length, 0);
  const crowded = [
    ...Array.from({ length: 2000 }, (_, i) => ({ cls: 'trunk', name: 'US-287', line, distM: i })),
    { cls: 'tertiary', name: 'Hover', line, distM: 40 },
    { cls: 'minor', name: '3rd', line, distM: 50 },
    { cls: 'secondary', name: '17th', line, distM: 60 },
  ];
  const grid = planRoads(crowded, 13.4, 1);
  assert.equal(grid.runs.filter((run) => run.bucket === 'neighborhood').length, 2);
  assert.equal(grid.runs.filter((run) => run.bucket === 'collector').length, 1);
  assert.ok(grid.runs.some((run) => run.bucket === 'arterial'));
  assert.ok(night.runs[0].hdr > 1);
  assert.ok(night.runs[0].haloAlpha > 0 && night.runs[0].haloAlpha < night.runs[0].coreAlpha);
  const day = planRoads([{ cls: 'primary', name: 'Main', line, distM: 10 }], 13, 0);
  assert.equal(day.runs[0].coreAlpha, 0);
  assert.equal(day.runs[0].asphalt, DAY_ASPHALT);
  const asphalt = parseInt(DAY_ASPHALT.slice(1), 16);
  assert.ok(asphalt >= parseInt(DAY_ASPHALT_DARK.slice(1), 16));
  assert.ok(asphalt <= parseInt(DAY_ASPHALT_LIGHT.slice(1), 16));
  assert.equal(day.joints.length, 0);
  assert.equal(night.joints.length, 0);
  const metro = planRoads([
    { cls: 'primary', name: 'I-25', line, distM: 400 },
    { cls: 'secondary', name: 'SH-119', line, distM: 800 },
    { cls: 'residential', name: 'Oak', line, distM: 100 },
  ], 10, 1);
  assert.equal(metro.runs.filter((run) => run.bucket === 'arterial').length, 1);
  assert.equal(metro.runs.filter((run) => run.bucket === 'collector').length, 1);
  assert.equal(metro.runs.filter((run) => run.bucket === 'neighborhood').length, 0);
  assert.ok(metro.runs[0].corePx < night.runs[0].corePx);
  assert.equal(metro.joints.length, 0);
  assert.equal(planRoads([{ cls: 'motorway', name: 'I-25', line, distM: 1 }], 8.4, 1).runs.length, 0);
  const shared: GlowRun[] = ['a', 'b', 'c'].map((name, index) => ({
    bucket: 'arterial' as const,
    line: [[-105.1, 40.16], [-105.1 + index * 0.01, 40.17]],
    haloPx: 18,
    corePx: 4,
    haloAlpha: 0.2,
    coreAlpha: 0.8,
    hdr: 2,
    asphalt: '#14171c',
    asphaltAlpha: 0.8,
    core: AMBER_CORE,
    halo: AMBER_HALO,
  }));
  assert.ok(jointsFor(shared).length >= 1);
});

test('valley spill stays off the ridge and off empty land', () => {
  const cells = [
    { lng: -105.2, lat: 40.2, elevation: 1500, radiance: 0.4 },
    { lng: -105.2, lat: 40.18, elevation: 1490, radiance: 0.01 },
    { lng: -105.22, lat: 40.2, elevation: 1750, radiance: 0 },
    { lng: -104.5, lat: 40.2, elevation: 1500, radiance: 0 },
  ];
  const alphas = valleySpill(cells, 2, 2);
  assert.equal(alphas[0], 0);
  assert.ok(alphas[1] > 0.02);
  assert.equal(alphas[2], 0);
  assert.equal(alphas[3], 0);
  const rgba = new Uint8ClampedArray(8);
  paintSpill([0, 0.2], rgba);
  assert.equal(rgba[3], 0);
  assert.equal(rgba[4], 0xf5);
  assert.equal(rgba[5], 0xb8);
  assert.equal(rgba[6], 0x58);
  assert.equal(nightLightChroma(rgba[4], rgba[5], rgba[6]), true);
  assert.ok(rgba[7] > 0 && rgba[7] < 80);
});

test('night water, marble continuity, and voltage stay distinct', () => {
  assert.equal(CESIUM_ION_TOKEN, '');
  assert.equal(EXAGGERATION_DEFAULT, 1);
  assert.ok(NIGHT_IMAGERY.brightness >= 0.8 && NIGHT_IMAGERY.brightness <= 1.35);
  assert.ok(NIGHT_IMAGERY.contrast <= 1.05);
  assert.ok(BLOOM.brightness >= -0.04 && BLOOM.brightness <= 0);
  assert.equal(DAY_BLOOM_ENABLED, false);
  assert.ok(DAY_IMAGERY.brightness >= 0.85 && DAY_IMAGERY.brightness <= 0.9);
  assert.equal(DAY_IMAGERY.contrast, 1.05);
  assert.equal(NIGHT_EXPOSURE, 1);
  assert.equal(NIGHT_SKY.toLowerCase(), '#08101d');
  assert.equal(NIGHT_HORIZON.toLowerCase(), '#16243a');
  assert.equal(NIGHT_GROUND.toLowerCase(), '#161d2b');
  assert.deepEqual(hexRgb(NIGHT_GROUND), [22, 29, 43]);
  const shown = linearGlobeColor(NIGHT_GROUND).map((channel) => Math.round((channel ** (1 / 2.2)) * 255));
  assert.deepEqual(shown, [22, 29, 43]);
  const pure = linearGlobeColor(NIGHT_GROUND);
  const nudged = nightGlobeBase();
  assert.ok(nudged[0] > pure[0] && nudged[1] > pure[1] && nudged[2] > pure[2]);
  assert.ok(nudged[0] / pure[0] > nudged[2] / pure[2]);
  assert.ok(nudged[0] < 22 / 255 && nudged[2] < 43 / 255);
  assert.equal(MOON_LIGHT.color.toLowerCase(), '#708ab5');
  assert.equal(NIGHT_ATMOSPHERE.skySaturation, 0);
  assert.ok(NIGHT_ATMOSPHERE.lightIntensity <= 2.5);
  assert.ok(NIGHT_ATMOSPHERE.rayleigh[2] / NIGHT_ATMOSPHERE.rayleigh[0] < 3.5);
  const marble = new Uint8ClampedArray([8, 8, 10, 30, 255, 148, 48, 90]);
  clearUnlitMarble(marble);
  assert.equal(marble[3], 0);
  assert.equal(marble[0], 0);
  assert.equal(marble[7], 90);
  const suburb = viirsAmberRgba(40, 36, 28);
  assert.ok(suburb[3] < 20);
  assert.ok(suburb[0] !== 255 || suburb[1] !== 174 || suburb[2] !== 66);
  const dim = viirsAmberRgba(4, 4, 6);
  assert.equal(dim[3], 0);
  const seam = new Uint8ClampedArray(8 * 4);
  seam[4] = 255;
  seam[5] = 174;
  seam[6] = 66;
  seam[7] = 200;
  sealViirsEdges(seam, 2, 2);
  assert.equal(seam[3], 200);
  assert.equal(seam[0], 255);
  const darkEdge = new Uint8ClampedArray(8 * 4);
  sealViirsEdges(darkEdge, 2, 2);
  assert.equal(darkEdge[3], 0);
  const bright = viirsAmberRgba(255, 255, 255);
  assert.deepEqual(bright, [255, 226, 168, 255]);
  assert.equal(nightLightChroma(bright[0], bright[1], bright[2]), true);
  const mid = viirsAmberRgba(192, 192, 192);
  assert.equal(nightLightChroma(mid[0], mid[1], mid[2]), true);
  assert.ok(mid[3] > 80);
  for (let luma = 0; luma <= 255; luma += 8) {
    const px = viirsAmberRgba(luma, luma, luma);
    if (px[3] === 0) continue;
    assert.equal(nightLightChroma(px[0], px[1], px[2]), true);
  }
  assert.equal(globeLighting(0.9), true);
  assert.equal(globeLighting(0.2), true);
  assert.equal(waterHex(1), '#0c2230');
  assert.equal(waterHex(0.4), '#1e4254');
  assert.notEqual(waterHex(0).toLowerCase(), '#0c2230');
  assert.notEqual(waterHex(1).toLowerCase(), AMBER_CORE);
  assert.equal(marbleContinuity(8, 1, true), 0.45);
  assert.ok(marbleContinuity(8.5, 1, true) < 0.45 && marbleContinuity(8.5, 1, true) > 0.22);
  assert.ok(Math.abs(marbleContinuity(9.5, 1, true) - 0.22) < 1e-9);
  assert.ok(Math.abs(marbleContinuity(10.5, 1, true) - 0.08) < 1e-9);
  assert.ok(marbleContinuity(11, 1, true) < 0.08);
  assert.equal(marbleContinuity(11.5, 1, true), 0);
  assert.equal(marbleContinuity(12, 1, true), 0);
  assert.equal(marbleContinuity(12.5, 1, true), 0);
  assert.equal(marbleContinuity(13.4, 1, true), 0);
  assert.equal(marbleContinuity(16, 1, true), 0);
  assert.equal(marbleContinuity(10, 1, false), 0);
  const clearNight = nightGroundHaze(true, false);
  assert.equal(clearNight.density, 0);
  assert.equal(clearNight.groundAtmosphere, false);
  assert.equal(nightGroundHaze(false, false).groundAtmosphere, true);
  assert.ok(NIGHT_SKY_FABRIC.includes('czm_gammaCorrect'));
  const zenith = hexRgb(NIGHT_SKY);
  const horizon = hexRgb(NIGHT_HORIZON);
  for (const byte of [...zenith, ...horizon]) {
    assert.ok(hdrDisplayedByte(byte, false) > byte + 30);
    assert.ok(Math.abs(hdrDisplayedByte(byte, true) - byte) <= 1);
  }
  const lifted = zenith.map((byte) => hdrDisplayedByte(byte, false));
  assert.ok(lifted[2] > 80);
  assert.equal(cleanVoltage(-999999), null);
  assert.ok(farLineOpacity(3, 9, 1) >= 0.14);
  assert.ok(transmissionWidthM(345) > transmissionWidthM(69));
  assert.notEqual(lineColor(345, false).toLowerCase(), AMBER_CORE);
  assert.ok(fogDensity(1, ['dense fog']) > fogDensity(1, []));
  const roof = parseInt(NIGHT_ROOF.slice(1), 16);
  assert.ok(roof >= parseInt(NIGHT_ROOF_DARK.slice(1), 16));
  assert.ok(roof <= parseInt(NIGHT_ROOF_LIGHT.slice(1), 16));
  assert.equal(NIGHT_ROOF.toLowerCase(), '#1e2a3d');
  assert.equal(NIGHT_WALL.toLowerCase(), '#141e2e');
  const lattice = towerFootprintM('lattice');
  assert.ok(lattice.width <= 2.2 && lattice.depth <= 2.2);
  const frame = towerFootprintM('h-frame');
  assert.ok(frame.width <= 1 && frame.depth <= 1);
  assert.ok(towerCrossarmM('lattice') > towerFootprintM('lattice').width * 4);
  assert.equal(towerCrossarmM('monopole'), 0);
  const box = { west: -105.12, east: -105.08, south: 40.14, north: 40.19 };
  const padded = padBoxTowardHeading(box, -105.1, 40.16, 270, 2.5);
  assert.ok(padded.west < box.west - (box.east - box.west));
  assert.equal(padded.east, box.east);
  assert.equal(padded.north, box.north);
  assert.equal(padded.south, box.south);
});

test('VIIRS level 8 meets across Denver and the Longmont row', () => {
  assert.equal(VIIRS_MAX_LEVEL, 8);
  assert.ok(VIIRS_URL.includes('VIIRS_Black_Marble'));
  assert.ok(VIIRS_URL.includes('GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'));
  const boulder = lngLatToTile(-105, 40, 8);
  const denver = lngLatToTile(-105, 39.75, 8);
  assert.equal(boulder.x, 53);
  assert.equal(denver.x, 53);
  assert.equal(boulder.y + 1, denver.y);
  const upper = tileBounds(8, boulder.x, boulder.y);
  const lower = tileBounds(8, denver.x, denver.y);
  assert.ok(Math.abs(upper.south - lower.north) < 1e-9);
  assert.ok(upper.south > 39.85 && upper.south < 40.05);
  assert.ok(upper.north > 40.3);
  const parentNorth = lngLatToTile(-105, 40, 7);
  const parentSouth = lngLatToTile(-105, 39.75, 7);
  assert.equal(parentNorth.x, parentSouth.x);
  assert.equal(parentNorth.y, parentSouth.y);
  assert.equal(parentNorth.x, 26);
  assert.equal(roadTileZoom(8.4), 0);
  assert.equal(roadTileZoom(9.5), 10);
  assert.equal(roadTileZoom(10.5), 10);
  assert.equal(roadTileZoom(11.5), 10);
  assert.equal(roadTileZoom(11.8), 12);
  assert.equal(roadTileZoom(13.4), 13);
  assert.equal(roadTileZoom(15.8), 14);
  assert.ok(roadTileLimit(10) >= 80);
  assert.equal(roadTileLimit(13.4), 64);
  const southUp = new Uint8ClampedArray([
    1, 1, 1, 255, 1, 1, 1, 255,
    9, 9, 9, 255, 9, 9, 9, 255,
  ]);
  flipImageRows(southUp, 2, 2);
  assert.equal(southUp[0], 9);
  assert.equal(southUp[12], 1);
});

test('the VIIRS tile over Longmont is lit on its southern rows', async () => {
  const tile = lngLatToTile(-105.1, 40.17, 8);
  const url = VIIRS_URL.replace('{z}', '8').replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
  assert.ok(url.includes('/GoogleMapsCompatible_Level8/8/'));
  const res = await fetch(url);
  assert.equal(res.status, 200);
  const png = new PNG(Buffer.from(await res.arrayBuffer()));
  const pixels = await new Promise<Uint8Array>((resolve) => png.decode((decoded: Uint8Array) => resolve(decoded)));
  assert.equal(png.width, 256);
  assert.equal(png.height, 256);
  const bounds = tileBounds(8, tile.x, tile.y);
  const frac = (bounds.north - 40.17) / (bounds.north - bounds.south);
  const row = Math.min(255, Math.max(0, Math.floor(frac * 256)));
  let lit = 0;
  for (let y = Math.max(0, row - 8); y <= Math.min(255, row + 8); y++) {
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const L = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
      if (L > 40) lit += 1;
    }
  }
  assert.ok(lit > 40, `expected lit pixels around Longmont, saw ${lit}`);
});

test('building footprints cover the view, and far ones dim instead of disappearing', () => {
  assert.ok(BUILDING_TILE_LIMIT >= 64);
  const tiles = buildingTiles(
    { west: -105.22, south: 40.08, east: -105.0, north: 40.24 },
    -105.1015,
    40.1672,
  );
  assert.ok(tiles.length > 9);
  assert.ok(tiles.some((item) => item.z === 14 && item.x === 3408 && item.y === 6192));
  assert.equal(buildingFade(400), 1);
  assert.ok(buildingFade(20000) > 0.3 && buildingFade(20000) < buildingFade(400));
  const tris = triangulateRing([0, 1, 1, 0], [0, 0, 1, 1]);
  assert.equal(tris.length, 6);
});

function combineGeometries(geometries: Cesium.Geometry[]) {
  assert.ok(geometries.length > 0);
  for (const geometry of geometries) {
    assert.ok(geometry.attributes.position?.values?.length);
  }
  return PrimitivePipeline.combineGeometry({
    instances: geometries.map((geometry) => new Cesium.GeometryInstance({ geometry })),
    ellipsoid: Cesium.Ellipsoid.WGS84,
    projection: new Cesium.GeographicProjection(),
    elementIndexUintSupported: true,
    scene3DOnly: false,
    vertexCacheOptimize: false,
    compressVertices: false,
    modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY, new Cesium.Matrix4()),
    createPickOffsets: false,
  });
}

test('building, road, and sky geometry survive combineGeometry', () => {
  assert.equal(usableRing([-105.1, 40.16, -105.1, 40.16, -105.09, 40.16]), null);
  assert.equal(usableRing([-105.1, 40.16, -105.09, 40.16, -105.08, 40.16]), null);
  assert.equal(usableRing([-105.1, 40.16, -105.1, 40.16000001, -105.0999, 40.16000001]), null);
  const block = [-105.101, 40.167, -105.1006, 40.167, -105.1006, 40.1673, -105.101, 40.1673, -105.101, 40.167];
  assert.ok(usableRing(block));
  const project = (lng: number, lat: number, height: number): [number, number, number] => {
    const c = Cesium.Cartesian3.fromDegrees(lng, lat, height);
    return [c.x, c.y, c.z];
  };
  const walls = emptyMesh();
  const roofs = emptyMesh();
  appendFootprint(walls, roofs, [-105.1, 40.16, -105.1, 40.16, -105.09, 40.17], 1500, 1512, project);
  appendFootprint(walls, roofs, [-105.1, 40.16, -105.09, 40.16, -105.08, 40.16, -105.1, 40.16], 1500, 1512, project);
  assert.equal(walls.indices.length, 0);
  assert.equal(roofs.indices.length, 0);
  appendFootprint(walls, roofs, block, 1500, 1512, project);
  const other = [-105.11, 40.15, -105.1096, 40.15, -105.1096, 40.1504, -105.11, 40.1504];
  appendFootprint(walls, roofs, other, 1520, 1530, project);
  const wallGeometry = createMassGeometry(walls, { red: 0.08, green: 0.12, blue: 0.18, alpha: 1 });
  const roofGeometry = createMassGeometry(roofs, { red: 0.12, green: 0.16, blue: 0.24, alpha: 0.84 });
  assert.ok(wallGeometry?.attributes.position?.values?.length);
  assert.ok(roofGeometry?.attributes.position?.values?.length);
  assert.equal(createMassGeometry(emptyMesh(), { red: 1, green: 1, blue: 1, alpha: 1 }), undefined);
  const combined = combineGeometries([wallGeometry, roofGeometry]);
  assert.ok(combined.geometries[0].attributes.position3DHigh.values.length > 0);
  assert.ok(combined.geometries[0].attributes.position3DLow.values.length > 0);
  assert.ok(combined.geometries[0].attributes.color.values.length > 0);

  const stripped = createMassGeometry(walls, { red: 1, green: 1, blue: 1, alpha: 1 });
  assert.ok(stripped);
  Cesium.GeometryPipeline.encodeAttribute(stripped, 'position', 'position3DHigh', 'position3DLow');
  assert.equal(stripped.attributes.position, undefined);
  assert.throws(() => PrimitivePipeline.combineGeometry({
    instances: [new Cesium.GeometryInstance({ geometry: stripped })],
    ellipsoid: Cesium.Ellipsoid.WGS84,
    projection: new Cesium.GeographicProjection(),
    elementIndexUintSupported: true,
    scene3DOnly: false,
    vertexCacheOptimize: false,
    compressVertices: false,
    modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY, new Cesium.Matrix4()),
    createPickOffsets: false,
  }), (err: unknown) => err instanceof TypeError && /values/.test((err as Error).message));

  const sky = Cesium.EllipsoidGeometry.createGeometry(new Cesium.EllipsoidGeometry({
    radii: new Cesium.Cartesian3(12000000, 12000000, 12000000),
    vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
    stackPartitions: 8,
    slicePartitions: 8,
  }));
  assert.ok(sky?.attributes.position?.values?.length);
  assert.doesNotThrow(() => combineGeometries([sky]));

  const heightsPath = createRequire(import.meta.url).resolve('@cesium/engine/Source/Assets/approximateTerrainHeights.json');
  ApproximateTerrainHeights._terrainHeights = JSON.parse(readFileSync(heightsPath, 'utf8'));
  const createRoad = (Cesium.GroundPolylineGeometry as unknown as {
    createGeometry: (geometry: Cesium.GroundPolylineGeometry) => Cesium.Geometry | undefined;
  }).createGeometry;
  const road = createRoad(new Cesium.GroundPolylineGeometry({
    positions: Cesium.Cartesian3.fromDegreesArray([-105.11, 40.16, -105.1, 40.165, -105.09, 40.17]),
    width: 4,
    granularity: 80,
  }));
  assert.ok(road?.attributes.position?.values?.length);
  assert.doesNotThrow(() => combineGeometries([road]));
  const duplicates = clipRoadLine([[-105.1, 40.16], [-105.1, 40.16]], -105.1, 40.16);
  assert.equal(duplicates.length, 0);
});

test('foreground roads stay lit and the horizon clip holds at city zoom', () => {
  assert.ok(ROAD_DRAPE_M <= 32);
  assert.equal(ROAD_GLOW_FADE_M, 280);
  assert.ok(roadPixelScale(12000) < roadPixelScale(1000));
  assert.equal(roadGlowAlpha(0), 1);
  assert.equal(roadGlowAlpha(160), 1);
  assert.equal(roadGlowAlpha(ROAD_GLOW_FADE_M), 1);
  assert.equal(roadGlowAlpha(2000), 1);
  const nearPx = roadWidthPx(0, 52, 16);
  assert.ok(nearPx.halo >= 28 && nearPx.halo < 52);
  assert.ok(nearPx.core >= 8);
  const farPx = roadWidthPx(4000, 52, 16, 13.4);
  assert.equal(farPx.halo, 52);
  assert.equal(farPx.core, 16);
  assert.ok(farPx.halo > nearPx.halo);
  const regionalPx = roadWidthPx(8000, 16, 7, 10);
  assert.ok(regionalPx.halo < 16);
  assert.ok(regionalPx.halo >= 11);
  assert.equal(roadFarM(13.4), 48000);
  assert.ok(roadFarM(10) > 100000);
  const line: [number, number][] = [[-105.1, 40.16], [-105.1, 40.5]];
  const parts = clipRoadLine(line, -105.1, 40.16);
  assert.ok(parts.length >= 1);
  const kept = parts.flat();
  assert.ok(kept.some((pt) => haversineM([-105.1, 40.16], pt) < 160));
  for (const pt of kept) {
    const d = haversineM([-105.1, 40.16], pt);
    assert.ok(d <= 22000);
  }
  for (let i = 1; i < kept.length; i++) {
    assert.ok(haversineM(kept[i - 1], kept[i]) < 130);
  }
  const street: [number, number][] = [[-105.1, 40.16], [-105.0996, 40.1603]];
  assert.ok(clipRoadLine(street, -105.1, 40.16).length >= 1);
});

test('longmont night selects the town z13 tile and builds road glow', () => {
  const view = LONGMONT;
  const town = lngLatToTile(view.lon, view.lat, 13);
  assert.equal(roadTileZoom(view.zoom), 13);
  assert.equal(town.x, 1704);
  assert.equal(town.y, 3096);
  const pose = viewToPose(view, 1080);
  const far = offsetLngLat(view.lon, view.lat, view.bearing, 80000);
  const wide = padBoxTowardHeading({
    west: Math.min(pose.cameraLon, far.lng),
    east: Math.max(pose.cameraLon, far.lng),
    south: view.lat - 0.3,
    north: view.lat + 0.3,
  }, view.lon, view.lat, view.bearing, 2.5);
  const tiles = roadTilesForView(view, wide);
  assert.ok(tiles.some((tile) => tile.z === 13 && tile.x === town.x && tile.y === town.y));
  const night = buildRoadGlow([
    { cls: 'primary', name: 'Main St', line: [[-105.11, 40.15], [-105.095, 40.18]] as [number, number][], distM: 180 },
    { cls: 'minor', name: '3rd Ave', line: [[-105.108, 40.164], [-105.096, 40.17]] as [number, number][], distM: 220 },
  ], view.zoom, 1, pose.cameraLon, pose.cameraLat);
  assert.ok(night.length > 0);
  assert.ok(night.some((piece) => piece.night && piece.bucket === 'arterial' && piece.haloPx >= 36));
  assert.ok(night.some((piece) => piece.night && piece.bucket === 'neighborhood' && piece.haloPx >= 28));
});

test('longmont night builds arterial and residential roads when day flips to night without a camera move', () => {
  const view = LONGMONT;
  const pose = viewToPose(view, 900);
  const away = haversineM([pose.cameraLon, pose.cameraLat], [view.lon, view.lat]);
  assert.ok(pose.heightAboveTarget > 800 && pose.heightAboveTarget < 4000);
  assert.ok(away > 1000 && away < roadFarM(view.zoom));
  // A horizon pick reads zoom ~9 and would drop the city grid. The link zoom stays.
  const zoom = roadZoomFor(view.zoom, 9.2, false);
  assert.equal(zoom, 13.4);
  assert.ok(zoom >= 11.8);
  assert.equal(roadTileZoom(zoom), 13);
  assert.equal(roadZoomFor(view.zoom, 15.2, true), 15.2);
  const dayKey = roadReloadKey(zoom, view.lon, view.lat, view.pitch, view.bearing, 'day', true);
  const nightKey = roadReloadKey(zoom, view.lon, view.lat, view.pitch, view.bearing, 'night', true);
  assert.notEqual(dayKey, nightKey);
  const roads = [
    { cls: 'primary', name: 'Main St', line: [[-105.11, 40.15], [-105.095, 40.18]] as [number, number][], distM: 180 },
    { cls: 'minor', name: '3rd Ave', line: [[-105.108, 40.164], [-105.096, 40.17]] as [number, number][], distM: 220 },
    { cls: 'residential', name: 'Pratt St', line: [[-105.106, 40.162], [-105.097, 40.172]] as [number, number][], distM: 240 },
    { cls: 'residential', name: 'Lyons', line: [[-105.28, 40.22], [-105.26, 40.23]] as [number, number][], distM: 14000 },
  ];
  const dropped = buildRoadGlow(roads, 9.2, 1, pose.cameraLon, pose.cameraLat);
  assert.equal(dropped.filter((piece) => piece.bucket === 'neighborhood').length, 0);
  const day = buildRoadGlow(roads, zoom, 0, pose.cameraLon, pose.cameraLat);
  assert.ok(day.length >= 4);
  assert.ok(day.every((piece) => !piece.night));
  const night = buildRoadGlow(roads, zoom, 1, pose.cameraLon, pose.cameraLat);
  const arterial = night.filter((piece) => piece.bucket === 'arterial');
  const neighborhood = night.filter((piece) => piece.bucket === 'neighborhood');
  assert.ok(arterial.length >= 1);
  assert.ok(neighborhood.length >= 3);
  for (const piece of arterial) {
    assert.equal(piece.night, true);
    assert.equal(piece.haloPx, 52);
    assert.equal(piece.corePx, 16);
    assert.ok(piece.haloAlpha > 0.2);
    assert.ok(piece.coreAlpha > 0.6);
    assert.equal(piece.poolFloor, 0.7);
    assert.equal(piece.poolAmp, 0.3);
  }
  for (const piece of neighborhood) {
    assert.equal(piece.night, true);
    assert.ok(piece.line.length >= 2);
    assert.equal(piece.haloPx, 30);
    assert.ok(piece.corePx >= 8);
    assert.ok(piece.coreAlpha > 0.3);
    assert.equal(piece.poolFloor, 0.25);
    assert.equal(piece.poolAmp, 0.75);
  }
});

test('night city light stays warm-white and feathered, with the town street in one piece', () => {
  for (const hex of [LAMP_CORE, LAMP_CORE_SOFT, LAMP_MID, LAMP_MID_DEEP, LAMP_SPILL, AMBER_CORE, AMBER_HALO]) {
    const [r, g, b] = hexRgb(hex);
    assert.equal(nightLightChroma(r, g, b), true, hex);
  }
  assert.equal(nightLightChroma(0xff, 0x2a, 0x00), false);
  assert.equal(nightLightChroma(0xff, 0x8c, 0x1a), false);
  const center = crossRoadFalloff(0.5);
  const edge = crossRoadFalloff(0);
  const shoulder = crossRoadFalloff(0.75);
  assert.ok(Math.abs(center.spill - 1) < 1e-9 && Math.abs(center.core - 1) < 1e-9);
  assert.ok(edge.spill < 0.03 && edge.core < 1e-3);
  assert.ok(shoulder.spill > edge.spill && shoulder.core < center.core);
  assert.equal(lampWave(0, 4, 0.7, 0.3), 1);
  assert.ok(Math.abs(lampWave(0.5 / 4, 4, 0.7, 0.3) - 0.7) < 1e-6);
  assert.equal(lampWave(0.5, 1, 0.25, 0.75), 0.25);
  assert.ok(CITY_LIGHT_SOURCE.includes('exp(-d * d * 4.0)'));
  assert.ok(CITY_LIGHT_SOURCE.includes('exp(-d * d * 14.0)'));
  assert.ok(CITY_LIGHT_SOURCE.includes('poolFloor + poolAmp * wave'));
  assert.ok(CITY_LIGHT_SOURCE.includes('material.diffuse = vec3(0.0)'));
  const mount = readFileSync(new URL('./mount.ts', import.meta.url), 'utf8');
  assert.equal(mount.includes('ClassificationType.BOTH'), false);
  assert.equal(mount.includes('new Cesium.PolylineGeometry'), false);
  assert.ok(mount.includes('GroundPolylineGeometry'));
  assert.ok(mount.includes('ClassificationType.TERRAIN'));
  assert.ok(mount.includes('CITY_LIGHT_SOURCE'));
  const halves = joinRoadContinuations([
    { cls: 'residential', name: 'Oak', line: [[-105.1, 40.16], [-105.09, 40.16]], distM: 40 },
    { cls: 'residential', name: 'Oak', line: [[-105.09, 40.16], [-105.08, 40.16]], distM: 90 },
  ]);
  assert.equal(halves.length, 1);
  assert.equal(halves[0].line.length, 3);
  assert.equal(halves[0].distM, 40);
  const crossing = joinRoadContinuations([
    { cls: 'residential', name: 'Oak', line: [[-105.1, 40.16], [-105.09, 40.16]], distM: 10 },
    { cls: 'residential', name: 'Oak', line: [[-105.09, 40.16], [-105.08, 40.16]], distM: 10 },
    { cls: 'residential', name: 'Elm', line: [[-105.09, 40.15], [-105.09, 40.16]], distM: 10 },
  ]);
  assert.equal(crossing.length, 3);
  const court = buildRoadGlow([
    { cls: 'residential', name: 'Court', line: [[-105.052, 39.914], [-105.0517, 39.91415]] as [number, number][], distM: 20 },
  ], 15.3, 1, -105.052, 39.914);
  assert.ok(court.length >= 1);
  assert.ok(court.every((piece) => piece.night && piece.haloPx >= 20 && piece.repeats >= 1));
  for (const piece of court) {
    for (const hex of [piece.core, piece.halo]) {
      const [r, g, b] = hexRgb(hex);
      assert.equal(nightLightChroma(r, g, b), true);
    }
  }
});

test('x-ray keeps buried planning notes and drops mains without a source and date', () => {
  const drawn = buildXrayGeometry({
    powerWays: [
      { power: 'cable', location: 'underground', voltage: '13', geom: [[-105.1, 40.16], [-105.09, 40.16]] },
      { power: 'line', location: 'overhead', voltage: '230', geom: [[-105.1, 40.16], [-105.09, 40.17]] },
    ],
    gas: [
      { typepipe: 'Interstate', geom: [[-104.9, 40.09], [-104.88, 40.09]] },
      { typepipe: 'Gathering', geom: [[-104.9, 40.1], [-104.88, 40.1]] },
    ],
    utilities: [{ man_made: 'water_works', name: 'Plant', geom: [[0, 0], [0.01, 0], [0.01, 0.01]] }],
    waterMains: [
      { source: '', date: '2020-01-01', geom: [[0, 0], [1, 1]] },
      { source: 'City of Longmont', date: '', geom: [[0, 0], [1, 1]] },
    ],
  });
  assert.ok(drawn.power.length > 0);
  assert.ok(drawn.gas.length > 0);
  assert.equal(drawn.plants.length, 1);
  assert.equal(drawn.water.length, 0);
  assert.ok(drawn.notes.length >= 2);
  assert.ok(drawn.notes.every((note) => note.text === PLANNING_NOTE));
  assert.equal(acceptedWaterMains([{ source: 'City of Longmont', date: '2024-06-01', geom: [[0, 0], [1, 0]] }]).length, 1);
});
