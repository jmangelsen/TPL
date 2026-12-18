/**
 * Cesium globe for /map. Terrain is Terrarium. Imagery is public.
 * Ion stays empty. Road light is draped geometry, never a billboard.
 */

import * as Cesium from 'cesium';
import type { CameraView } from '../map/cameraLink';
import type { LngLat } from '../grid3d/geo';
import { haversineM, type BBox } from '../grid3d/geo';
import { loadGridTiles } from '../grid3d/tileSource';
import { voltageAllowed } from '../grid3d/voltage';
import { FUEL_TYPES, plantMinMw } from '../gridStyle';
import { loadDc3dGeometry } from '../dc3d/load';
import { loadMapData } from '../mapData';
import { keepVisibleLabels } from '../map/labelCollision';
import { dedupeLabels, streetLabelVisible } from '../map/labels';
import { XRAY_GAS_HEX, XRAY_PLANT_HEX, XRAY_POWER_HEX, xrayOn, subscribeXray } from '../map/xray';
import { getLighting, subscribeLighting } from '../terrain/lighting';
import { effectiveDate, nightFactor, sunPose } from '../terrain/sun';
import { mixHex } from '../terrain/blackMarble';
import {
  MAP_FOV_RAD,
  cesiumDegreesToMapPitch,
  cesiumPitchRadians,
  distanceForZoom,
  metersPerPixel,
  offsetLngLat,
  poseToView,
  viewToPose,
} from './camera';
import {
  CITY_LIGHT_SOURCE,
  ROAD_DRAPE_M,
  buildRoadGlow,
  roadDistance,
  roadZoomFor,
} from './glow';
import {
  LAMP_CORE,
  LAMP_MID,
  LAMP_SPILL,
  ANALYSIS_DAY,
  ANALYSIS_IMAGERY,
  BLOOM,
  CESIUM_ION_TOKEN,
  DAY_BLOOM_ENABLED,
  DAY_GROUND,
  DAY_IMAGERY,
  DAY_MIE,
  DAY_RAYLEIGH,
  MOON_LIGHT,
  NIGHT_ATMOSPHERE,
  NIGHT_EXPOSURE,
  NIGHT_GROUND,
  NIGHT_HORIZON,
  NIGHT_IMAGERY,
  NIGHT_SKY,
  NIGHT_STEEL,
  OSM_TILEJSON,
  OSM_VECTOR_TILES,
  REALISTIC_IMAGERY,
  VIIRS_CREDIT,
  VIIRS_MAX_LEVEL,
  VIIRS_URL,
  buildingRoof,
  buildingWall,
  farLineOpacity,
  flipImageRows,
  globeLighting,
  imageryTone,
  linearGlobeColor,
  nightGlobeBase,
  lineColor,
  marbleContinuity,
  NIGHT_SKY_FABRIC,
  nightGroundHaze,
  paintViirsAmber,
  sealViirsEdges,
  plantColumnM,
  substationSizeM,
  tierMinZoom,
  towerCrossarmM,
  towerFootprintM,
  transmissionPixels,
  waterHex,
} from './style';
import { buildingTiles, coveringTiles, padBoxTowardHeading, roadTileZoom, roadTilesForView } from './tiles';
import { createMassGeometry } from './massGeometry';
import { appendFootprint, buildingFade, emptyMesh, footprintDistance, massBucket, type MeshDraft } from './masses';
import { createTerrariumTerrain } from './terrain';
import { readVectorTile, type VectorItem } from './vector';
import { buildXrayGeometry, type XrayGas, type XrayMain, type XrayUtility, type XrayWay } from './xrayGeom';

export type MapFlags = {
  plants: boolean;
  transmission: boolean;
  substations: boolean;
  dataCenters: boolean;
  water: boolean;
  roads: boolean;
  buildings: boolean;
  labels: boolean;
  realistic: boolean;
  tech: Record<string, boolean>;
  bands: Record<string, boolean>;
  spin: boolean;
};

export type PickHit = {
  kind: 'plant' | 'transmission' | 'substation' | 'dataCenter';
  props: Record<string, unknown>;
  lngLat: [number, number];
};

export type CesiumAdapter = {
  getCenter: () => { lng: number; lat: number };
  getZoom: () => number;
  getPitch: () => number;
  getBearing: () => number;
  getBounds: () => { getWest: () => number; getSouth: () => number; getEast: () => number; getNorth: () => number };
  getCanvas: () => HTMLCanvasElement;
  getContainer: () => HTMLElement;
  project: (lngLat: [number, number]) => { x: number; y: number };
  on: (type: string, fn: () => void) => void;
  off: (type: string, fn: () => void) => void;
  fitBounds: (bounds: [[number, number], [number, number]], options?: { maxZoom?: number }) => void;
  flyTo: (opts: { center: [number, number]; zoom?: number; pitch?: number; bearing?: number }) => void;
};

export type CesiumHandle = {
  adapter: CesiumAdapter;
  destroy: () => void;
  setFlags: (flags: MapFlags) => void;
  setExaggeration: (value: number) => void;
  setWeather: (headlines: string[]) => void;
  flyTo: (view: Partial<CameraView> & { lon: number; lat: number }) => void;
  faceNorth: () => void;
};

const LONGMONT = { west: -105.2, south: 40.12, east: -105.0, north: 40.22 };
const CITY_LIGHT_TYPE = 'TplCityLight';

let cityLightReady = false;

/**
 * Register the fabric once. `Material.fromType` then copies each batch's own
 * uniforms. A second `new Material({ type })` would otherwise inherit the
 * first batch's lamp spacing.
 */
function ensureCityLight(): void {
  if (cityLightReady) return;
  const cache = (Cesium.Material as unknown as {
    _materialCache?: {
      addMaterial: (type: string, def: unknown) => void;
      getMaterial: (type: string) => unknown;
    };
  })._materialCache;
  if (!cache) return;
  if (!cache.getMaterial(CITY_LIGHT_TYPE)) {
    cache.addMaterial(CITY_LIGHT_TYPE, {
      fabric: {
        type: CITY_LIGHT_TYPE,
        uniforms: {
          coreColor: cssColor(LAMP_CORE),
          midColor: cssColor(LAMP_MID),
          spillColor: cssColor(LAMP_SPILL),
          spillAlpha: 0.4,
          coreAlpha: 0.7,
          poolFloor: 0.7,
          poolAmp: 0.3,
          repeats: 1,
        },
        source: CITY_LIGHT_SOURCE,
      },
      translucent: () => true,
    });
  }
  cityLightReady = true;
}

/** 0–1 only. Values above 1 wrap inside the terrain classifier and turn amber into green. */
function unitColor(hex: string, alpha: number): Cesium.Color {
  const color = Cesium.Color.fromCssColorString(hex);
  color.red = Math.min(1, Math.max(0, color.red));
  color.green = Math.min(1, Math.max(0, color.green));
  color.blue = Math.min(1, Math.max(0, color.blue));
  color.alpha = Math.min(1, Math.max(0, alpha));
  return color;
}

function cssColor(hex: string, alpha = 1): Cesium.Color {
  return unitColor(hex, alpha);
}

/** Imagery is gamma-corrected before the HDR tonemap. The bare globe is not. */
function globeBase(hex: string, night = false): Cesium.Color {
  const [r, g, b] = night ? nightGlobeBase() : linearGlobeColor(hex);
  return new Cesium.Color(r, g, b, 1);
}

function asLine(value: unknown): LngLat[] {
  if (!Array.isArray(value)) return [];
  const out: LngLat[] = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lng = Number(pair[0]);
    const lat = Number(pair[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) out.push([lng, lat]);
  }
  return out;
}

function flatDegrees(line: LngLat[]): number[] {
  const out: number[] = [];
  let prev = '';
  for (const [lng, lat] of line) {
    const key = `${lng.toFixed(6)},${lat.toFixed(6)}`;
    if (key === prev) continue;
    prev = key;
    out.push(lng, lat);
  }
  return out;
}

function inBox(lng: number, lat: number, box: BBox, pad = 0): boolean {
  return lng >= box.west - pad && lng <= box.east + pad && lat >= box.south - pad && lat <= box.north + pad;
}

function lineHits(line: LngLat[], box: BBox, pad = 0): boolean {
  return line.some(([lng, lat]) => inBox(lng, lat, box, pad));
}

function fuelHex(name: string): string {
  return FUEL_TYPES.find((item) => item.id === name)?.color ?? '#9AA0A6';
}

function techOn(tech: Record<string, boolean>, name: string): boolean {
  if (tech[name] === false) return false;
  if ((name === 'Gas' || name === 'Natural Gas') && tech['Natural Gas'] === false) return false;
  return true;
}

let vectorTemplatePromise: Promise<string> | null = null;
function vectorTemplate(): Promise<string> {
  if (!vectorTemplatePromise) {
    vectorTemplatePromise = fetch(OSM_TILEJSON)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { tiles?: string[] } | null) => {
        const url = body?.tiles?.[0];
        return typeof url === 'string' && url.includes('{z}') ? url : OSM_VECTOR_TILES;
      })
      .catch(() => OSM_VECTOR_TILES);
  }
  return vectorTemplatePromise;
}

export function mountCesium(
  host: HTMLElement,
  options: {
    view: CameraView;
    flags: MapFlags;
    onPick: (hit: PickHit | null, screen: { x: number; y: number }) => void;
    onReady: () => void;
  },
): CesiumHandle {
  Cesium.Ion.defaultAccessToken = CESIUM_ION_TOKEN;
  const cesiumBase = '/cesium/';
  (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL = cesiumBase;
  const moduleUrl = Cesium.buildModuleUrl as typeof Cesium.buildModuleUrl & { setBaseUrl?: (url: string) => void };
  moduleUrl.setBaseUrl?.(cesiumBase);
  const hiddenCredits = document.createElement('div');
  const viewer = new Cesium.Viewer(host, {
    animation: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    vrButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: false,
    sceneModePicker: false,
    selectionIndicator: false,
    timeline: false,
    navigationHelpButton: false,
    baseLayer: false,
    terrainProvider: createTerrariumTerrain(),
    skyAtmosphere: new Cesium.SkyAtmosphere(),
    shouldAnimate: false,
    scene3DOnly: true,
    useBrowserRecommendedResolution: false,
    creditContainer: hiddenCredits,
  });

  const scene = viewer.scene;
  scene.highDynamicRange = true;
  scene.postProcessStages.bloom.enabled = true;
  scene.postProcessStages.bloom.uniforms.contrast = BLOOM.contrast;
  scene.postProcessStages.bloom.uniforms.brightness = BLOOM.brightness;
  scene.postProcessStages.bloom.uniforms.delta = BLOOM.delta;
  scene.postProcessStages.bloom.uniforms.sigma = BLOOM.sigma;
  scene.postProcessStages.bloom.uniforms.stepSize = BLOOM.stepSize;
  scene.fog.enabled = true;
  scene.fog.minimumBrightness = 0.03;
  scene.globe.baseColor = globeBase(DAY_GROUND);
  scene.globe.showGroundAtmosphere = true;
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.tileCacheSize = 400;
  scene.globe.preloadAncestors = true;
  scene.globe.preloadSiblings = true;
  scene.globe.loadingDescendantLimit = 40;
  scene.backgroundColor = Cesium.Color.fromCssColorString('#010308');
  scene.logarithmicDepthBuffer = true;
  scene.msaaSamples = host.clientWidth < 500 ? 1 : 2;
  scene.globe.maximumScreenSpaceError = host.clientWidth < 500 ? 2.4 : 1.5;
  const frustum = viewer.camera.frustum;
  // MapLibre's vertical FOV. The sky strip at pitch 68 comes from the pitch
  // curve in camera.ts, which lifts the look until the horizon is in frame.
  if (frustum instanceof Cesium.PerspectiveFrustum) frustum.fov = MAP_FOV_RAD;
  const sunLight = new Cesium.SunLight();
  const moonLight = new Cesium.DirectionalLight({
    direction: Cesium.Cartesian3.clone(Cesium.Cartesian3.UNIT_Z),
    color: Cesium.Color.fromCssColorString(MOON_LIGHT.color),
    intensity: MOON_LIGHT.intensity,
  });

  const control = scene.screenSpaceCameraController;
  control.tiltEventTypes = [Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH];
  control.rotateEventTypes = Cesium.CameraEventType.LEFT_DRAG;
  control.zoomEventTypes = [Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.PINCH];
  control.minimumZoomDistance = 40;
  control.enableCollisionDetection = false;
  const mercator = new Cesium.WebMercatorTilingScheme();

  const analysisNight = viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
    url: ANALYSIS_IMAGERY,
    credit: 'Basemap: Esri, HERE, Garmin, USGS, EPA',
    maximumLevel: 16,
    tilingScheme: mercator,
  }));
  const analysisDay = viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
    url: ANALYSIS_DAY,
    credit: 'Basemap: Esri, HERE, Garmin, USGS, EPA',
    maximumLevel: 16,
    tilingScheme: mercator,
  }));
  viewer.imageryLayers.raise(analysisNight);
  const usgs = viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
    url: REALISTIC_IMAGERY[1],
    credit: 'Imagery: USGS',
    maximumLevel: 16,
    tilingScheme: mercator,
  }));
  const esri = viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
    url: REALISTIC_IMAGERY[0],
    credit: 'Imagery: Esri, Maxar, Earthstar Geographics',
    maximumLevel: 19,
    tilingScheme: mercator,
  }));
  const marble = addMarble(viewer);

  const city = new Cesium.CustomDataSource('tpl-city');
  const infra = new Cesium.CustomDataSource('tpl-infra');
  const buried = new Cesium.CustomDataSource('tpl-xray');
  void viewer.dataSources.add(city);
  void viewer.dataSources.add(infra);
  void viewer.dataSources.add(buried);
  const labels = scene.primitives.add(new Cesium.LabelCollection()) as Cesium.LabelCollection;
  const ground: Cesium.GroundPolylinePrimitive[] = [];
  const masses: Cesium.Primitive[] = [];
  const nightSky = buildNightSky();
  scene.primitives.add(nightSky);
  const picks = new Map<string, PickHit>();

  let flags = options.flags;
  let headlines: string[] = [];
  let exaggeration = 1;
  let destroyed = false;
  let applying = false;
  let userMoved = false;
  let reseats = 0;
  let lastGround = Number.NaN;
  let desired = options.view;
  let generation = 0;
  let active: AbortController | null = null;
  let timer = 0;
  let flying = false;
  let again = false;
  let lightDue = false;
  const listeners = new Map<string, Set<() => void>>();

  function emit(type: string) {
    listeners.get(type)?.forEach((fn) => fn());
  }
  function canvasHeight(): number {
    const measured = viewer.canvas.clientHeight || host.clientHeight || 0;
    return Math.max(640, measured);
  }
  function groundHeight(lng: number, lat: number): number {
    const carto = Cesium.Cartographic.fromDegrees(lng, lat);
    const h = scene.globe.getHeight(carto);
    return h == null || !Number.isFinite(h) ? 0 : h;
  }
  function readView(): CameraView {
    const canvas = viewer.canvas;
    const center = pickLngLat(canvas.clientWidth / 2, canvas.clientHeight / 2);
    const pitchDeg = Cesium.Math.toDegrees(viewer.camera.pitch);
    const headingDeg = Cesium.Math.toDegrees(viewer.camera.heading);
    if (!center) {
      const c = viewer.camera.positionCartographic;
      const lat = Cesium.Math.toDegrees(c.latitude);
      return {
        lon: Cesium.Math.toDegrees(c.longitude),
        lat,
        zoom: Math.max(2, Math.min(18, poseToView({
          targetLon: 0, targetLat: lat, heightAboveTarget: c.height, range: Math.max(40, c.height),
          pitchDeg, headingDeg, cameraLon: 0, cameraLat: 0,
        }, canvasHeight()).zoom)),
        pitch: Math.min(85, Math.max(0, cesiumDegreesToMapPitch(pitchDeg))),
        bearing: ((headingDeg % 360) + 360) % 360,
      };
    }
    const target = Cesium.Cartesian3.fromDegrees(center.lng, center.lat, groundHeight(center.lng, center.lat));
    const range = Math.max(40, Cesium.Cartesian3.distance(viewer.camera.position, target));
    return poseToView({
      targetLon: center.lng,
      targetLat: center.lat,
      heightAboveTarget: 0,
      range,
      pitchDeg,
      headingDeg,
      cameraLon: 0,
      cameraLat: 0,
    }, canvasHeight());
  }
  function settledView(): CameraView {
    const picked = readView();
    if (userMoved) return picked;
    return { ...desired, zoom: roadZoomFor(desired.zoom, picked.zoom, false) };
  }
  function pickLngLat(x: number, y: number): { lng: number; lat: number } | null {
    const ray = viewer.camera.getPickRay(new Cesium.Cartesian2(x, y));
    if (!ray) return null;
    const hit = scene.globe.pick(ray, scene);
    if (!hit) return null;
    const c = Cesium.Cartographic.fromCartesian(hit);
    return { lng: Cesium.Math.toDegrees(c.longitude), lat: Cesium.Math.toDegrees(c.latitude) };
  }
  function viewBox(): BBox {
    const canvas = viewer.canvas;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    const view = settledView();
    const corners = [
      pickLngLat(8, h * 0.28),
      pickLngLat(w - 8, h * 0.28),
      pickLngLat(8, h - 8),
      pickLngLat(w - 8, h - 8),
      pickLngLat(w / 2, h * 0.62),
      pickLngLat(w / 2, h / 2),
    ].filter((item): item is { lng: number; lat: number } => !!item);
    let box: BBox;
    if (corners.length >= 2) {
      box = {
        west: Math.min(...corners.map((c) => c.lng)),
        east: Math.max(...corners.map((c) => c.lng)),
        south: Math.min(...corners.map((c) => c.lat)),
        north: Math.max(...corners.map((c) => c.lat)),
      };
    } else {
      const mpp = metersPerPixel(view.zoom, view.lat);
      const halfLat = (h * mpp) / 110540;
      const halfLng = (w * mpp) / (111320 * Math.max(0.2, Math.cos((view.lat * Math.PI) / 180)));
      box = { west: view.lon - halfLng, east: view.lon + halfLng, south: view.lat - halfLat, north: view.lat + halfLat };
    }
    const far = offsetLngLat(
      view.lon,
      view.lat,
      view.bearing,
      distanceForZoom(view.zoom, view.lat, Math.max(640, h)),
    );
    const cam = viewer.camera.positionCartographic;
    const camLng = Cesium.Math.toDegrees(cam.longitude);
    const camLat = Cesium.Math.toDegrees(cam.latitude);
    box = {
      west: Math.min(box.west, far.lng, camLng),
      east: Math.max(box.east, far.lng, camLng),
      south: Math.min(box.south, far.lat, camLat),
      north: Math.max(box.north, far.lat, camLat),
    };
    return padBoxTowardHeading(box, view.lon, view.lat, view.bearing, 2.5);
  }
  function cameraAt(view: CameraView, height: number): { destination: Cesium.Cartesian3; orientation: { heading: number; pitch: number; roll: number } } {
    const pose = viewToPose(view, height);
    const sampled = groundHeight(pose.targetLon, pose.targetLat);
    const ground = sampled > 80 && sampled < 9000 ? sampled : 0;
    return {
      destination: Cesium.Cartesian3.fromDegrees(
        pose.cameraLon,
        pose.cameraLat,
        ground + Math.max(40, pose.heightAboveTarget),
      ),
      orientation: {
        heading: Cesium.Math.toRadians(pose.headingDeg),
        pitch: cesiumPitchRadians(view.pitch),
        roll: 0,
      },
    };
  }
  function applyLook(view: CameraView, animate: boolean) {
    desired = view;
    userMoved = false;
    reseats = 0;
    lastGround = Number.NaN;
    applying = true;
    const release = () => {
      applying = false;
      emit('moveend');
      emit('idle');
      schedule();
    };
    const shot = cameraAt(view, canvasHeight());
    if (!animate) {
      viewer.camera.setView(shot);
      release();
      return;
    }
    viewer.camera.flyTo({
      destination: shot.destination,
      orientation: shot.orientation,
      duration: 1.15,
      complete: release,
      cancel: release,
    });
  }
  function nightNow(view: CameraView): { sun: number; lights: number } {
    const light = getLighting();
    const date = effectiveDate(light.preset, light.hour, view.lat, view.lon);
    const sun = nightFactor(sunPose(date, view.lat, view.lon).altitudeDeg);
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(date);
    viewer.clock.shouldAnimate = false;
    return { sun, lights: light.cityLights ? sun : 0 };
  }
  function applyLight(view = readView()) {
    const { sun, lights } = nightNow(view);
    const night = sun > 0.55;
    scene.globe.enableLighting = globeLighting(sun);
    if (night) {
      moonLight.direction = moonDirection(view.lon, view.lat, moonLight.direction);
      moonLight.color = Cesium.Color.fromCssColorString(MOON_LIGHT.color);
      moonLight.intensity = MOON_LIGHT.intensity;
      scene.light = moonLight;
      scene.globe.lambertDiffuseMultiplier = 0.62;
      scene.globe.vertexShadowDarkness = 0.42;
    } else {
      scene.light = sunLight;
      scene.globe.lambertDiffuseMultiplier = 0.9;
      scene.globe.vertexShadowDarkness = 0.3;
    }
    const weather = /fog|mist|haze|smoke|blizzard|snow|drizzle/i.test(headlines.join(' '));
    const haze = nightGroundHaze(night, weather, headlines);
    scene.fog.enabled = haze.density > 0;
    scene.fog.density = haze.density;
    scene.fog.minimumBrightness = 0;
    scene.globe.showGroundAtmosphere = haze.groundAtmosphere;
    scene.globe.baseColor = globeBase(night ? NIGHT_GROUND : DAY_GROUND, night);
    scene.backgroundColor = Cesium.Color.fromCssColorString(night ? NIGHT_SKY : '#d5dde6');
    const scatter = night ? NIGHT_ATMOSPHERE.rayleigh : DAY_RAYLEIGH;
    const mie = night ? NIGHT_ATMOSPHERE.mie : DAY_MIE;
    writeScatter(scene.globe.atmosphereRayleighCoefficient, scatter);
    writeScatter(scene.globe.atmosphereMieCoefficient, mie);
    scene.globe.atmosphereLightIntensity = night ? 0 : 10;
    scene.globe.atmosphereBrightnessShift = night ? NIGHT_ATMOSPHERE.groundBrightness : 0;
    scene.globe.atmosphereSaturationShift = night ? NIGHT_ATMOSPHERE.groundSaturation : 0;
    scene.globe.atmosphereHueShift = night ? NIGHT_ATMOSPHERE.groundHue : 0;
    scene.postProcessStages.exposure = night ? NIGHT_EXPOSURE : 1;
    scene.postProcessStages.bloom.enabled = night || DAY_BLOOM_ENABLED;
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.show = !night;
      writeScatter(scene.skyAtmosphere.atmosphereRayleighCoefficient, scatter);
      writeScatter(scene.skyAtmosphere.atmosphereMieCoefficient, mie);
      scene.skyAtmosphere.atmosphereLightIntensity = night ? NIGHT_ATMOSPHERE.lightIntensity : 50;
      scene.skyAtmosphere.brightnessShift = night ? NIGHT_ATMOSPHERE.skyBrightness : -0.04;
      scene.skyAtmosphere.saturationShift = night ? NIGHT_ATMOSPHERE.skySaturation : 0.06;
      scene.skyAtmosphere.hueShift = night ? NIGHT_ATMOSPHERE.skyHue : 0;
    }
    if (scene.skyBox) scene.skyBox.show = !night;
    nightSky.show = night;
    if (scene.moon) scene.moon.show = night;
    const tone = imageryTone(sun, true);
    const dim = xrayOn() ? 0.62 : 1;
    analysisDay.show = !flags.realistic && !night;
    analysisNight.show = !flags.realistic && sun > 0.04;
    analysisDay.brightness = DAY_IMAGERY.brightness;
    analysisDay.contrast = DAY_IMAGERY.contrast;
    analysisDay.saturation = DAY_IMAGERY.saturation;
    analysisDay.gamma = 1;
    analysisDay.alpha = (1 - sun) * dim;
    analysisNight.brightness = NIGHT_IMAGERY.brightness;
    analysisNight.contrast = NIGHT_IMAGERY.contrast;
    analysisNight.saturation = NIGHT_IMAGERY.saturation;
    analysisNight.gamma = 1;
    analysisNight.alpha = sun * dim;
    usgs.show = flags.realistic;
    esri.show = flags.realistic;
    for (const layer of [usgs, esri]) {
      layer.brightness = flags.realistic ? tone.brightness : 1;
      layer.saturation = tone.saturation;
      layer.gamma = 1;
      layer.alpha = dim;
    }
    if (flags.realistic && night) {
      usgs.brightness = 0.7;
      esri.brightness = 0.7;
      usgs.contrast = 1.02;
      esri.contrast = 1.02;
    }
    marble.brightness = 1;
    marble.contrast = 1;
    marble.hue = 0;
    marble.saturation = 1;
    marble.gamma = 1;
    marble.alpha = marbleContinuity(view.zoom, lights, true);
    marble.show = marble.alpha > 0.02;
  }

  function clearGround() {
    for (const prim of ground) {
      if (!prim.isDestroyed()) scene.groundPrimitives.remove(prim);
    }
    ground.length = 0;
    for (const prim of masses) {
      if (!prim.isDestroyed()) scene.primitives.remove(prim);
    }
    masses.length = 0;
  }
  function addPolylines(lines: number[][], widthPx: number, color: Cesium.Color) {
    addGround(lines, Math.max(1.15, widthPx), new Cesium.PolylineMaterialAppearance({
      translucent: color.alpha < 0.98,
      material: Cesium.Material.fromType('Color', { color }),
    }));
  }

  /**
   * One ribbon per street. The gaussian lives in the fabric, so a divided
   * highway is two overlapping pools instead of four hard rails. Terrain
   * classification leaves the building meshes dark on top of the light.
   */
  function addCityLights(
    lines: number[][],
    widthPx: number,
    spillAlpha: number,
    coreAlpha: number,
    poolFloor: number,
    poolAmp: number,
    repeats: number,
  ) {
    ensureCityLight();
    const material = Cesium.Material.fromType(CITY_LIGHT_TYPE, {
      coreColor: cssColor(LAMP_CORE),
      midColor: cssColor(LAMP_MID),
      spillColor: cssColor(LAMP_SPILL),
      spillAlpha,
      coreAlpha,
      poolFloor,
      poolAmp,
      repeats,
    });
    addGround(lines, Math.max(8, widthPx), new Cesium.PolylineMaterialAppearance({
      translucent: true,
      material,
    }));
  }

  function addGround(lines: number[][], widthPx: number, appearance: Cesium.PolylineMaterialAppearance) {
    const instances: Cesium.GeometryInstance[] = [];
    for (const flat of lines) {
      if (flat.length < 4) continue;
      const positions = Cesium.Cartesian3.fromDegreesArray(flat);
      if (positions.length < 2) continue;
      instances.push(new Cesium.GeometryInstance({
        geometry: new Cesium.GroundPolylineGeometry({
          positions,
          width: widthPx,
          granularity: ROAD_DRAPE_M,
        }),
      }));
    }
    for (let i = 0; i < instances.length; i += 80) {
      const prim = new Cesium.GroundPolylinePrimitive({
        geometryInstances: instances.slice(i, i + 80),
        appearance,
        classificationType: Cesium.ClassificationType.TERRAIN,
        asynchronous: true,
      });
      scene.groundPrimitives.add(prim);
      ground.push(prim);
    }
  }
  function remember(entity: Cesium.Entity, hit: PickHit) {
    picks.set(String(entity.id), hit);
  }

  function drawRoads(items: VectorItem[], view: CameraView, lights: number) {
    if (!flags.roads) return [];
    const target = view;
    const roads = items.filter((item) => item.kind === 'road').flatMap((item) => item.lines.map((line) => ({
      cls: item.cls,
      name: item.name,
      line,
      distM: roadDistance(line, target.lon, target.lat),
    })));
    const asphalt = new Map<string, number[][]>();
    const pools = new Map<string, {
      width: number;
      spillAlpha: number;
      coreAlpha: number;
      poolFloor: number;
      poolAmp: number;
      repeats: number;
      lines: number[][];
    }>();
    const carto = viewer.camera.positionCartographic;
    const camLng = Cesium.Math.toDegrees(carto.longitude);
    const camLat = Cesium.Math.toDegrees(carto.latitude);
    const built = buildRoadGlow(roads, view.zoom, lights, camLng, camLat);
    for (const run of built) {
      const flat = flatDegrees(run.line);
      if (!run.night) {
        const dayWidth = run.bucket === 'arterial' ? 4.6 : run.bucket === 'collector' ? 3.2 : run.bucket === 'neighborhood' ? 2.4 : 1.8;
        const width = dayWidth;
        const key = `${run.asphalt}:${width.toFixed(2)}`;
        asphalt.set(key, [...(asphalt.get(key) ?? []), flat]);
        continue;
      }
      const width = Math.max(8, run.haloPx);
      const key = [
        width.toFixed(1),
        run.haloAlpha.toFixed(2),
        run.coreAlpha.toFixed(2),
        run.poolFloor.toFixed(2),
        run.repeats,
      ].join(':');
      const bag = pools.get(key) ?? {
        width,
        spillAlpha: run.haloAlpha,
        coreAlpha: run.coreAlpha,
        poolFloor: run.poolFloor,
        poolAmp: run.poolAmp,
        repeats: run.repeats,
        lines: [],
      };
      bag.lines.push(flat);
      pools.set(key, bag);
    }
    for (const [key, lines] of asphalt) {
      const width = Number(key.split(':')[1]) || 3;
      const hex = key.split(':')[0] || '#5b626b';
      addPolylines(lines, width, unitColor(hex, 0.94));
    }
    for (const bag of pools.values()) {
      addCityLights(bag.lines, bag.width, bag.spillAlpha, bag.coreAlpha, bag.poolFloor, bag.poolAmp, bag.repeats);
    }
    if (view.zoom >= 11) {
      const rails = items.filter((item) => item.kind === 'rail').flatMap((item) => item.lines.map(flatDegrees));
      addPolylines(rails, 1.8, unitColor(lights > 0.45 ? '#6e675f' : '#8a8178', 0.9));
    }
  }

  function drawWater(items: VectorItem[], lights: number) {
    if (!flags.water) return;
    const color = cssColor(waterHex(lights), lights > 0.7 ? 0.94 : 0.86);
    for (const item of items) {
      if (item.kind === 'water') {
        for (const ring of item.lines) {
          const flat = flatDegrees(ring);
          if (flat.length < 6) continue;
          city.entities.add({
            polygon: {
              hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(flat)),
              material: color,
              height: 0,
              classificationType: Cesium.ClassificationType.TERRAIN,
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
          });
        }
      }
      if (item.kind === 'waterway') {
        for (const line of item.lines) addPolylines([flatDegrees(line)], 2.2, color);
      }
    }
  }

  function drawBuildings(items: VectorItem[], view: CameraView, lights: number) {
    if (!flags.buildings || view.zoom < 13) return;
    const roofHex = buildingRoof(lights);
    const wallHex = buildingWall(lights);
    const walls: MeshDraft[] = [emptyMesh(), emptyMesh(), emptyMesh(), emptyMesh()];
    const roofs: MeshDraft[] = [emptyMesh(), emptyMesh(), emptyMesh(), emptyMesh()];
    const project = (lng: number, lat: number, height: number): [number, number, number] => {
      const c = Cesium.Cartesian3.fromDegrees(lng, lat, height);
      return [c.x, c.y, c.z];
    };
    const carto = viewer.camera.positionCartographic;
    const camLng = Cesium.Math.toDegrees(carto.longitude);
    const camLat = Cesium.Math.toDegrees(carto.latitude);
    const fallback = lastGround > 80 && lastGround < 9000 ? lastGround : groundHeight(view.lon, view.lat);
    for (const item of items) {
      if (item.kind !== 'building' || item.lines[0]?.length < 3) continue;
      const ring = item.lines[0];
      const flat = ccwFlat(flatDegrees(ring));
      if (flat.length < 6) continue;
      const dist = footprintDistance(ring, camLng, camLat);
      const bucket = massBucket(dist);
      const [lng, lat] = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
      const sampled = groundHeight(lng, lat);
      const ground = sampled > 80 && sampled < 9000 ? sampled : (fallback > 80 ? fallback : 0);
      if (!(ground > 80)) continue;
      const height = Math.max(4, item.heightM);
      appendFootprint(walls[bucket], roofs[bucket], flat, ground, ground + height, project);
    }
    for (let bucket = 0; bucket < 4; bucket++) {
      const fade = buildingFade([800, 3000, 7000, 14000][bucket]);
      addMass(walls[bucket], unitColor(wallHex, fade));
      addMass(roofs[bucket], unitColor(roofHex, fade));
    }
  }
  function addMass(mesh: MeshDraft, color: Cesium.Color) {
    const geometry = createMassGeometry(mesh, color);
    if (!geometry) return;
    const translucent = color.alpha < 0.999;
    const prim = new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({ geometry }),
      appearance: new Cesium.Appearance({
        translucent,
        closed: true,
        renderState: {
          depthTest: { enabled: true },
          depthMask: !translucent,
          blending: translucent ? Cesium.BlendingState.ALPHA_BLEND : Cesium.BlendingState.DISABLED,
          cull: { enabled: false },
        },
        vertexShaderSource: MASS_VS,
        fragmentShaderSource: MASS_FS,
      }),
      asynchronous: false,
      releaseGeometryInstances: true,
    });
    scene.primitives.add(prim);
    masses.push(prim);
  }

  function drawLabels(items: VectorItem[], view: CameraView) {
    labels.removeAll();
    if (!flags.labels) return;
    const rows: { lng: number; lat: number; text: string; kind: string }[] = [];
    for (const item of items) {
      if (item.kind === 'place' && item.name) {
        const cls = item.cls;
        const show = (cls === 'city' || cls === 'town') ? view.zoom >= 8
          : cls === 'village' ? view.zoom >= 11
            : view.zoom >= 13.4;
        if (!show) continue;
        const point = item.lines[0]?.[0];
        if (point) rows.push({ lng: point[0], lat: point[1], text: item.name, kind: 'place' });
      }
      if (item.kind === 'roadName' && item.name && view.zoom >= 14.6) {
        const mid = item.lines[0]?.[Math.floor((item.lines[0].length - 1) / 2)];
        if (mid) rows.push({ lng: mid[0], lat: mid[1], text: item.name, kind: 'road' });
      }
    }
    const kept = dedupeLabels(rows, view.zoom >= 14 ? 180 : 900, 70);
    const camera = viewer.camera.position;
    const ranked = kept
      .map((row) => {
        const position = Cesium.Cartesian3.fromDegrees(row.lng, row.lat, groundHeight(row.lng, row.lat) + 8);
        return { ...row, position, dist: Cesium.Cartesian3.distance(camera, position) };
      })
      .filter((row) => streetLabelVisible(row.dist, row.kind))
      .sort((a, b) => a.dist - b.dist);
    const canvas = viewer.canvas;
    const projected = ranked.flatMap((row) => {
      const win = Cesium.SceneTransforms.worldToWindowCoordinates(scene, row.position);
      if (!win) return [];
      return [{ ...row, x: win.x, y: win.y, sizePx: row.kind === 'place' ? 13 : 12 }];
    });
    const places = projected.filter((row) => row.kind !== 'road');
    const roads = keepVisibleLabels(
      projected.filter((row) => row.kind === 'road'),
      canvas.clientWidth || 1280,
      canvas.clientHeight || 800,
    );
    for (const row of [...places, ...roads].slice(0, 48)) {
      labels.add({
        position: row.position,
        text: row.text,
        font: row.kind === 'place' ? '600 13px sans-serif' : '12px sans-serif',
        fillColor: Cesium.Color.fromCssColorString('#d5dde6'),
        outlineColor: Cesium.Color.fromCssColorString('#0b1016'),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        scaleByDistance: row.kind === 'road'
          ? new Cesium.NearFarScalar(200, 1, 1800, 0.62)
          : new Cesium.NearFarScalar(400, 1.05, 90000, 0.42),
        distanceDisplayCondition: row.kind === 'road'
          ? new Cesium.DistanceDisplayCondition(0, 1800)
          : undefined,
        disableDepthTestDistance: row.kind === 'road' ? 700 : 1200,
      });
    }
  }

  function drawInfra(data: Awaited<ReturnType<typeof loadMapData>>, bundle: Awaited<ReturnType<typeof loadGridTiles>> | null, campuses: Awaited<ReturnType<typeof loadDc3dGeometry>> | null, box: BBox, view: CameraView, lights: number) {
    infra.entities.removeAll();
    picks.clear();
    const pad = Math.max(0.04, (box.east - box.west) * 0.2);
    if (flags.transmission && data.transmission) {
      let n = 0;
      for (const feature of data.transmission.features) {
        const props = feature.properties as unknown as Record<string, unknown>;
        const kv = cleanKv(props.voltageKV ?? props.VOLTAGE);
        if (!voltageAllowed(kv, flags.bands)) continue;
        const geom = feature.geometry;
        const lines = geom.type === 'LineString' ? [asLine(geom.coordinates)] : geom.type === 'MultiLineString' ? (geom.coordinates as unknown[]).map(asLine) : [];
        for (const line of lines) {
          if (line.length < 2 || !lineHits(line, box, pad)) continue;
          const mid = line[Math.floor(line.length / 2)];
          const reach = distanceForZoom(view.zoom, view.lat, canvasHeight()) * 2.4;
          const t = Math.min(1, haversineM(mid, [view.lon, view.lat]) / Math.max(800, reach));
          const alpha = farLineOpacity(view.zoom, tierMinZoom(kv), t);
          const entity = infra.entities.add({
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(flatDegrees(line)),
              width: transmissionPixels(kv, view.zoom, mid[1]),
              material: cssColor(lineColor(kv, flags.realistic), alpha),
              clampToGround: true,
              classificationType: Cesium.ClassificationType.TERRAIN,
            },
          });
          remember(entity, { kind: 'transmission', props, lngLat: mid });
          if (++n > 1400) break;
        }
      }
    }
    if (flags.substations) {
      const rows = data.substations.features
        .map((feature) => {
          const [lng, lat] = feature.geometry.coordinates;
          const props = feature.properties as unknown as Record<string, unknown>;
          const kv = cleanKv(props.voltageKV ?? props.VOLTAGE ?? props.MAX_VOLT);
          return { feature, lng, lat, props, kv, d: haversineM([lng, lat], [view.lon, view.lat]) };
        })
        .filter((row) => voltageAllowed(row.kv, flags.bands) && inBox(row.lng, row.lat, box, pad) && (view.zoom >= 6 || (row.kv ?? 0) >= 230))
        .sort((a, b) => a.d - b.d)
        .slice(0, 360);
      for (const row of rows) {
        const size = substationSizeM(row.kv);
        const tall = view.zoom >= 12;
        const color = cssColor(lights > 0.5 ? '#8e97a1' : '#d7dee6', 0.95);
        const entity = infra.entities.add({
          position: Cesium.Cartesian3.fromDegrees(row.lng, row.lat, tall ? size * 0.08 : 0),
          box: tall ? {
            dimensions: new Cesium.Cartesian3(size, size * 0.72, Math.max(6, size * 0.16)),
            material: color,
            heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
          } : undefined,
          point: tall ? undefined : {
            pixelSize: Math.max(4, Math.min(9, (row.kv ?? 69) / 80)),
            color,
            outlineColor: Cesium.Color.fromCssColorString('#10151c'),
            outlineWidth: 1,
            disableDepthTestDistance: 2000,
          },
        });
        remember(entity, { kind: 'substation', props: row.props, lngLat: [row.lng, row.lat] });
      }
    }
    if (flags.plants) {
      const minMw = plantMinMw(view.zoom);
      const plants = data.plants.features
        .map((feature) => {
          const [lng, lat] = feature.geometry.coordinates;
          const props = feature.properties as unknown as Record<string, unknown>;
          const name = String(props.plantType ?? props.technology ?? 'Other');
          const mw = Number(props.capacityMW ?? 0);
          return { lng, lat, props, name, mw, d: haversineM([lng, lat], [view.lon, view.lat]) };
        })
        .filter((row) => row.mw >= minMw && techOn(flags.tech, row.name) && inBox(row.lng, row.lat, box, pad))
        .sort((a, b) => a.d - b.d)
        .slice(0, 320);
      for (const row of plants) {
        const height = plantColumnM(row.mw) * (flags.realistic ? 0.45 : 1);
        const color = cssColor(lights > 0.45 ? mixHex(fuelHex(row.name), '#243044', 0.62) : fuelHex(row.name), 0.94);
        const entity = infra.entities.add({
          position: Cesium.Cartesian3.fromDegrees(row.lng, row.lat, height / 2),
          cylinder: {
            length: height,
            topRadius: 16,
            bottomRadius: 26,
            material: color,
            heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
          },
        });
        remember(entity, { kind: 'plant', props: row.props, lngLat: [row.lng, row.lat] });
      }
    }
    if (bundle && view.zoom >= 12 && flags.transmission) {
      const towers = bundle.towers
        .filter((tower) => voltageAllowed(tower.voltageKv, flags.bands) && inBox(tower.lng, tower.lat, box, 0.02))
        .sort((a, b) => haversineM([a.lng, a.lat], [view.lon, view.lat]) - haversineM([b.lng, b.lat], [view.lon, view.lat]))
        .slice(0, 220);
      for (const tower of towers) drawTower(tower.lng, tower.lat, tower.kind, tower.heightM, lights > 0.5);
      if (flags.realistic) {
        const spans = bundle.spans
          .filter((span) => voltageAllowed(span.voltageKv, flags.bands) && lineHits(span.path, box, 0.02))
          .slice(0, 180);
        for (const span of spans) {
          const positions = span.path.map(([lng, lat], index) => {
            const t = span.path.length <= 1 ? 0 : index / (span.path.length - 1);
            const attach = span.h1 + (span.h2 - span.h1) * t;
            const sag = Math.sin(t * Math.PI) * Math.min(28, span.lengthM * 0.012);
            return Cesium.Cartesian3.fromDegrees(lng, lat, groundHeight(lng, lat) + Math.max(6, attach - sag));
          });
          if (positions.length >= 2) {
            infra.entities.add({
              polyline: {
                positions,
                width: 1.4,
                material: cssColor(lineColor(span.voltageKv, true), 0.8),
                arcType: Cesium.ArcType.NONE,
              },
            });
          }
        }
      }
    }
    if (bundle && flags.plants && view.zoom >= 10) {
      if (techOn(flags.tech, 'Solar')) {
        for (const array of bundle.solar.slice(0, 60)) {
          for (const ring of array.rings) {
            const flat = flatDegrees(ring);
            if (flat.length < 6 || !inBox(array.lng, array.lat, box, pad)) continue;
            infra.entities.add({
              polygon: {
                hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(flat)),
                material: cssColor('#2a3d28', 0.9),
                height: 0,
                classificationType: Cesium.ClassificationType.TERRAIN,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              },
            });
          }
        }
      }
      if (techOn(flags.tech, 'Wind')) {
        const turbines = bundle.turbines.filter((item) => inBox(item.lng, item.lat, box, pad)).slice(0, 36);
        for (const turbine of turbines) {
          const hub = turbine.hubHeightM || 80;
          const rotor = turbine.rotorDiameterM || 90;
          infra.entities.add({
            position: Cesium.Cartesian3.fromDegrees(turbine.lng, turbine.lat, hub / 2),
            cylinder: {
              length: hub,
              topRadius: 1.4,
              bottomRadius: 2.2,
              material: cssColor(lights > 0.5 ? '#9aa3ad' : '#d5dbe2', 1),
              heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
            },
          });
          const spin = flags.spin && flags.realistic;
          infra.entities.add({
            position: Cesium.Cartesian3.fromDegrees(turbine.lng, turbine.lat, hub),
            orientation: new Cesium.CallbackProperty(() => {
              const roll = spin ? (performance.now() / 900) % (Math.PI * 2) : 0;
              return Cesium.Transforms.headingPitchRollQuaternion(
                Cesium.Cartesian3.fromDegrees(turbine.lng, turbine.lat, hub),
                new Cesium.HeadingPitchRoll(0, 0, roll),
              );
            }, false),
            box: {
              dimensions: new Cesium.Cartesian3(rotor, 1.1, 0.35),
              material: cssColor(lights > 0.5 ? '#b7c0c8' : '#e6ebf0', 0.95),
              heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
            },
          });
        }
      }
    }
    if (flags.dataCenters) {
      const drawn: [number, number][] = [];
      if (campuses && view.zoom >= 12) {
        for (const campus of campuses) {
          for (const building of campus.buildings) {
            if (!building.ring?.length || !lineHits(building.ring, box, 0.01)) continue;
            const flat = flatDegrees(building.ring);
            if (flat.length < 6) continue;
            infra.entities.add({
              polygon: {
                hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(flat)),
                material: cssColor(lights > 0.45 ? '#1e2938' : '#c4b8a4', 0.96),
                extrudedHeight: building.heightM || 14,
                height: 0,
                heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
                extrudedHeightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
                closeTop: true,
                closeBottom: false,
              },
            });
            drawn.push(building.ring[0]);
          }
        }
      }
      for (const feature of data.dataCenters.features) {
        const [lng, lat] = feature.geometry.coordinates;
        if (!inBox(lng, lat, box, pad)) continue;
        if (drawn.some((point) => haversineM(point, [lng, lat]) < 400)) continue;
        const props = feature.properties as unknown as Record<string, unknown>;
        const entity = infra.entities.add({
          position: Cesium.Cartesian3.fromDegrees(lng, lat, 8),
          box: {
            dimensions: new Cesium.Cartesian3(48, 36, 16),
            material: cssColor(lights > 0.45 ? '#8a6a32' : '#E0B15A', 0.95),
            heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
          },
        });
        remember(entity, { kind: 'dataCenter', props, lngLat: [lng, lat] });
      }
    }
  }

  async function drawXray(box: BBox) {
    buried.entities.removeAll();
    if (!xrayOn()) return;
    const padBox = {
      west: box.west - 0.25,
      east: box.east + 0.25,
      south: box.south - 0.15,
      north: box.north + 0.15,
    };
    const hitsTown = !(padBox.east < LONGMONT.west || padBox.west > LONGMONT.east || padBox.north < LONGMONT.south || padBox.south > LONGMONT.north);
    const [place, gasFile] = await Promise.all([
      hitsTown ? import('../../data/places/longmont.json').then((mod) => mod.default as unknown as {
        powerWays: XrayWay[];
        utilities: XrayUtility[];
      }).catch(() => null) : Promise.resolve(null),
      import('../../data/xray/eia-gas-front-range.json').then((mod) => mod.default as {
        features?: { properties?: { typepipe?: string | null }; geometry?: { coordinates?: number[][] } }[];
      }).catch(() => null),
    ]);
    if (destroyed || !xrayOn()) return;
    const powerWays = (place?.powerWays ?? []).filter((way) => lineHits(way.geom, padBox));
    const utilities = (place?.utilities ?? []).filter((site) => lineHits(site.geom, padBox));
    const gas: XrayGas[] = [];
    for (const feature of gasFile?.features ?? []) {
      const line = asLine(feature.geometry?.coordinates);
      if (line.length >= 2 && lineHits(line, padBox)) gas.push({ typepipe: feature.properties?.typepipe, geom: line });
    }
    const drawn = buildXrayGeometry({ powerWays, gas, utilities, waterMains: [] as XrayMain[] });
    const depth = drawn.depthM * exaggeration;
    const addDash = (lines: LngLat[][], hex: string, cap: number) => {
      lines.slice(0, cap).forEach((line) => {
        const positions = line.map(([lng, lat]) => Cesium.Cartesian3.fromDegrees(lng, lat, groundHeight(lng, lat) - depth));
        const material = new Cesium.PolylineDashMaterialProperty({ color: cssColor(hex, 0.95), dashLength: 16 });
        buried.entities.add({
          polyline: { positions, width: 3, material, depthFailMaterial: material, clampToGround: false, arcType: Cesium.ArcType.NONE },
        });
      });
    };
    addDash(drawn.power, XRAY_POWER_HEX, 500);
    addDash(drawn.gas, XRAY_GAS_HEX, 500);
    for (const ring of drawn.plants) {
      const flat = flatDegrees(ring);
      if (flat.length < 6) continue;
      buried.entities.add({
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(flat)),
          material: cssColor(XRAY_PLANT_HEX, 0.35),
          outline: true,
          outlineColor: cssColor(XRAY_PLANT_HEX, 0.9),
          height: 2,
          heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
        },
      });
    }
    for (const note of drawn.notes.slice(0, 80)) {
      labels.add({
        position: Cesium.Cartesian3.fromDegrees(note.lng, note.lat, groundHeight(note.lng, note.lat) + 16),
        text: note.text,
        font: '11px sans-serif',
        fillColor: Cesium.Color.fromCssColorString('#d5dde6'),
        outlineColor: Cesium.Color.fromCssColorString('#0b1016'),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }
  }

  function schedule(delay = 420) {
    if (delay === 0) lightDue = true;
    window.clearTimeout(timer);
    const wait = lightDue ? 0 : delay;
    timer = window.setTimeout(() => {
      lightDue = false;
      void refresh();
    }, wait);
  }

  async function refresh() {
    if (destroyed) return;
    if (flying) {
      again = true;
      return;
    }
    flying = true;
    again = false;
    const token = ++generation;
    const ctrl = new AbortController();
    active = ctrl;
    const view = settledView();
    const box = viewBox();
    applyLight(view);
    let items: VectorItem[] = [];
    let grid: Awaited<ReturnType<typeof loadGridTiles>> | null = null;
    let campuses: Awaited<ReturnType<typeof loadDc3dGeometry>> | null = null;
    const dataPromise = loadMapData();
    const vectorPromise = loadRoadItems(box, view, ctrl.signal);
    const gridPromise = view.zoom >= 11 && (flags.transmission || flags.plants)
      ? loadGridTiles(box, ctrl.signal).catch(() => null)
      : Promise.resolve(null);
    const campusPromise = flags.dataCenters && view.zoom >= 12
      ? loadDc3dGeometry().catch(() => null)
      : Promise.resolve(null);
    try {
      const [data, vectors, bundle, halls] = await Promise.all([dataPromise, vectorPromise, gridPromise, campusPromise]);
      if (destroyed || token !== generation) return;
      items = vectors;
      grid = bundle;
      campuses = halls;
      const { lights } = nightNow(view);
      clearGround();
      city.entities.removeAll();
      drawRoads(items, view, lights);
      drawWater(items, lights);
      drawLabels(items, view);
      drawInfra(data, grid, campuses, box, view, lights);
      if (!destroyed && token === generation && view.zoom >= 13) {
        const footprints = await loadBuildingItems(box, view, ctrl.signal);
        if (!destroyed && token === generation) {
          const built = footprints.length
            ? items.filter((item) => item.kind !== 'building').concat(footprints)
            : items;
          drawBuildings(built, view, lights);
        }
      } else if (!destroyed && token === generation) {
        drawBuildings(items, view, lights);
      }
      await drawXray(box);
      if (destroyed || token !== generation) return;
    } catch (err) {
      if (ctrl.signal.aborted || destroyed) return;
      console.warn('[cesium] refresh failed', err);
    } finally {
      flying = false;
      if (!destroyed && again) {
        again = false;
        schedule(0);
      }
    }
  }

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.canvas);
  handler.setInputAction((click: { position: Cesium.Cartesian2 }) => {
    const picked = scene.pick(click.position);
    const id = picked && typeof picked === 'object' && 'id' in picked ? (picked as { id?: { id?: string } }).id : null;
    const key = id && typeof id === 'object' && id.id ? String(id.id) : '';
    const hit = key ? picks.get(key) ?? null : null;
    options.onPick(hit, { x: click.position.x, y: click.position.y });
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  const onMoveStart = () => {
    if (!applying) userMoved = true;
  };
  const onMoveEnd = () => {
    if (applying) return;
    emit('moveend');
    emit('idle');
    schedule();
  };
  const onCameraChanged = () => {
    if (applying) return;
    schedule();
  };
  function reseat() {
    if (destroyed || reseats > 10) return;
    const measured = viewer.canvas.clientHeight || host.clientHeight || 0;
    if (measured < 200) return;
    const sampled = groundHeight(desired.lon, desired.lat);
    const ground = sampled > 80 && sampled < 9000 ? sampled : 0;
    const pose = viewToPose(desired, canvasHeight());
    const clearance = viewer.camera.positionCartographic.height - ground;
    const off = Math.abs(clearance - pose.heightAboveTarget);
    if (userMoved && off < 250) return;
    if (off < 40 && (ground > 80 || reseats > 0)) return;
    lastGround = ground;
    reseats += 1;
    applying = true;
    viewer.camera.setView(cameraAt(desired, canvasHeight()));
    window.setTimeout(() => { applying = false; }, 80);
    schedule();
  }
  const onTiles = (queued: number) => { if (queued === 0) reseat(); };
  viewer.camera.moveStart.addEventListener(onMoveStart);
  viewer.camera.moveEnd.addEventListener(onMoveEnd);
  viewer.camera.changed.addEventListener(onCameraChanged);
  scene.globe.tileLoadProgressEvent.addEventListener(onTiles);
  const seatTimer = window.setInterval(reseat, 900);
  const stopLight = subscribeLighting(() => { applyLight(); schedule(0); });
  const stopXray = subscribeXray(() => schedule());

  applyLight(options.view);
  applyLook(options.view, false);
  options.onReady();

  const adapter: CesiumAdapter = {
    getCenter: () => {
      const view = readView();
      return { lng: view.lon, lat: view.lat };
    },
    getZoom: () => readView().zoom,
    getPitch: () => readView().pitch,
    getBearing: () => readView().bearing,
    getBounds: () => {
      const box = viewBox();
      return { getWest: () => box.west, getSouth: () => box.south, getEast: () => box.east, getNorth: () => box.north };
    },
    getCanvas: () => viewer.canvas,
    getContainer: () => host,
    project: (lngLat) => {
      const c = Cesium.Cartesian3.fromDegrees(lngLat[0], lngLat[1], groundHeight(lngLat[0], lngLat[1]));
      const win = Cesium.SceneTransforms.worldToWindowCoordinates(scene, c);
      return win ? { x: win.x, y: win.y } : { x: 0, y: 0 };
    },
    on: (type, fn) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    off: (type, fn) => listeners.get(type)?.delete(fn),
    fitBounds: (bounds, fit) => {
      const [sw, ne] = bounds;
      const lon = (sw[0] + ne[0]) / 2;
      const lat = (sw[1] + ne[1]) / 2;
      const latSpan = Math.max(200, (ne[1] - sw[1]) * 110540);
      const lngSpan = Math.max(200, (ne[0] - sw[0]) * 111320 * Math.cos((lat * Math.PI) / 180));
      const h = canvasHeight();
      const w = viewer.canvas.clientWidth || 1200;
      const mpp = Math.max(latSpan / h, lngSpan / w) * 1.3;
      let zoom = poseToView({
        targetLon: lon, targetLat: lat, heightAboveTarget: 0, range: 1.5 * h * mpp,
        pitchDeg: -90, headingDeg: 0, cameraLon: lon, cameraLat: lat,
      }, h).zoom;
      if (fit?.maxZoom != null) zoom = Math.min(zoom, fit.maxZoom);
      applyLook({ lon, lat, zoom, pitch: 0, bearing: readView().bearing }, true);
    },
    flyTo: (opts) => {
      const current = readView();
      applyLook({
        lon: opts.center[0],
        lat: opts.center[1],
        zoom: opts.zoom ?? current.zoom,
        pitch: opts.pitch ?? current.pitch,
        bearing: opts.bearing ?? current.bearing,
      }, true);
    },
  };

  return {
    adapter,
    destroy: () => {
      destroyed = true;
      generation += 1;
      active?.abort();
      window.clearTimeout(timer);
      window.clearInterval(seatTimer);
      stopLight();
      stopXray();
      handler.destroy();
      viewer.camera.moveStart.removeEventListener(onMoveStart);
      viewer.camera.moveEnd.removeEventListener(onMoveEnd);
      viewer.camera.changed.removeEventListener(onCameraChanged);
      scene.globe.tileLoadProgressEvent.removeEventListener(onTiles);
      if (!viewer.isDestroyed()) viewer.destroy();
    },
    setFlags: (next) => {
      flags = next;
      applyLight();
      schedule();
    },
    setExaggeration: (value) => {
      exaggeration = value;
      scene.verticalExaggeration = value;
      scene.verticalExaggerationRelativeHeight = 0;
      schedule();
    },
    setWeather: (next) => {
      headlines = next;
      applyLight();
    },
    flyTo: (view) => {
      const current = readView();
      applyLook({
        lon: view.lon,
        lat: view.lat,
        zoom: view.zoom ?? current.zoom,
        pitch: view.pitch ?? current.pitch,
        bearing: view.bearing ?? current.bearing,
      }, true);
    },
    faceNorth: () => {
      const current = readView();
      applyLook({ ...current, bearing: 0 }, true);
    },
  };

  function drawTower(lng: number, lat: number, kind: string, heightM: number, night: boolean) {
    const h = Math.max(14, heightM);
    const color = cssColor(night ? NIGHT_STEEL : '#9aa3ad', 0.98);
    const foot = towerFootprintM(kind);
    const arm = towerCrossarmM(kind);
    const posts = kind === 'h-frame' ? [-4.2, 4.2] : [0];
    for (const east of posts) {
      const [plng, plat] = shiftMeters(lng, lat, east, 0);
      infra.entities.add({
        position: Cesium.Cartesian3.fromDegrees(plng, plat, h / 2),
        box: {
          dimensions: new Cesium.Cartesian3(foot.width, foot.depth, h),
          material: color,
          heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
        },
      });
    }
    if (arm > 0) {
      infra.entities.add({
        position: Cesium.Cartesian3.fromDegrees(lng, lat, h * 0.82),
        box: {
          dimensions: new Cesium.Cartesian3(arm, 0.32, 0.38),
          material: color,
          heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
        },
      });
    }
  }

  function addMarble(target: Cesium.Viewer): Cesium.ImageryLayer {
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: VIIRS_URL,
      maximumLevel: VIIRS_MAX_LEVEL,
      minimumLevel: 0,
      credit: VIIRS_CREDIT,
      tilingScheme: mercator,
      tileWidth: 256,
      tileHeight: 256,
      hasAlphaChannel: true,
      enablePickFeatures: false,
    });
    const inner = provider.requestImage.bind(provider);
    const patched = provider as unknown as { requestImage: typeof provider.requestImage };
    patched.requestImage = (x, y, level, request) => {
      const pending = inner(x, y, level, request);
      if (!pending) return undefined;
      // A resolved transparent canvas is a successful tile, so Cesium drops
      // the parent and leaves a hard hole. Failures and cancellations reject
      // and the coarser tile keeps showing until this one arrives.
      return Promise.resolve(pending).then((image) => {
        if (!image) return undefined;
        if (request && request.state === Cesium.RequestState.CANCELLED) return undefined;
        return toneTile(image as CanvasImageSource);
      });
    };
    return target.imageryLayers.addImageryProvider(provider);
  }
}

function cleanKv(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1200) return null;
  return n;
}

function imageCanvas(source: CanvasImageSource): HTMLCanvasElement {
  const width = 'width' in source ? Number(source.width) : 256;
  const height = 'height' in source ? Number(source.height) : 256;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  return canvas;
}

function toneTile(source: CanvasImageSource): HTMLCanvasElement {
  const canvas = imageCanvas(source);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('VIIRS canvas unavailable');
  // ImageBitmap from fetchImage is already flipY'd (south in row 0) and the
  // GPU does not flip a bitmap again. A canvas is flipped on upload, so
  // flipImageRows puts north back in row 0. Longmont stays in the southern
  // rows of tile 8/96/53 instead of swapping with the dark ridge.
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const preflipped = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
  if (preflipped) flipImageRows(image.data, canvas.width, canvas.height);
  paintViirsAmber(image.data);
  sealViirsEdges(image.data, canvas.width, canvas.height);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

const MASS_VS = `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec4 color;
in float batchId;
out vec4 v_color;
void main() {
  vec4 p = czm_computePosition();
  v_color = color;
  gl_Position = czm_modelViewProjectionRelativeToEye * p;
}
`;

const MASS_FS = `
in vec4 v_color;
void main() {
  out_FragColor = czm_gammaCorrect(v_color);
}
`;

function buildNightSky(): Cesium.Primitive {
  const radius = 12000000;
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.EllipsoidGeometry({
        radii: new Cesium.Cartesian3(radius, radius, radius),
        vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
        stackPartitions: 24,
        slicePartitions: 32,
      }),
    }),
    appearance: new Cesium.MaterialAppearance({
      flat: true,
      closed: false,
      faceForward: false,
      materialSupport: Cesium.MaterialAppearance.MaterialSupport.TEXTURED,
      material: new Cesium.Material({
        fabric: {
          uniforms: {
            zenithColor: Cesium.Color.fromCssColorString(NIGHT_SKY),
            horizonColor: Cesium.Color.fromCssColorString(NIGHT_HORIZON),
          },
          source: NIGHT_SKY_FABRIC,
        },
      }),
      renderState: {
        cull: { enabled: true, face: Cesium.CullFace.FRONT },
        depthTest: { enabled: true },
        depthMask: false,
      },
    }),
    asynchronous: false,
    cull: false,
    show: false,
  });
}

function writeScatter(target: Cesium.Cartesian3 | undefined, rgb: readonly [number, number, number]): void {
  if (!target) return;
  target.x = rgb[0];
  target.y = rgb[1];
  target.z = rgb[2];
}

/** Cesium drops clockwise footprints. GeoJSON outers are already CCW; this covers the rest. */
function ccwFlat(flat: number[]): number[] {
  const n = Math.floor(flat.length / 2);
  if (n < 3) return flat;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sum += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  if (sum >= 0) return flat;
  const rev: number[] = [];
  for (let i = n - 1; i >= 0; i--) rev.push(flat[i * 2], flat[i * 2 + 1]);
  return rev;
}

/** Light travels down and from the east, about 50° above the horizon. */
function moonDirection(lng: number, lat: number, result: Cesium.Cartesian3): Cesium.Cartesian3 {
  const origin = Cesium.Cartesian3.fromDegrees(lng, lat);
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
  const local = Cesium.Cartesian3.normalize(new Cesium.Cartesian3(-0.55, 0.18, -0.82), new Cesium.Cartesian3());
  return Cesium.Matrix4.multiplyByPointAsVector(enu, local, result);
}

function shiftMeters(lng: number, lat: number, eastM: number, northM: number): [number, number] {
  const latRad = (lat * Math.PI) / 180;
  return [
    lng + eastM / (111320 * Math.max(0.2, Math.cos(latRad))),
    lat + northM / 110540,
  ];
}

async function fetchVectorTiles(
  template: string,
  tiles: { z: number; x: number; y: number }[],
  signal: AbortSignal,
): Promise<VectorItem[]> {
  const items: VectorItem[] = [];
  await Promise.all(tiles.map(async (tile) => {
    if (signal.aborted) return;
    const url = template.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) return;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length < 8) return;
      items.push(...readVectorTile(buf, tile.z, tile.x, tile.y));
    } catch {
      /* a missed tile leaves a gap, not a crash */
    }
  }));
  return items;
}

async function loadRoadItems(box: BBox, view: CameraView, signal: AbortSignal): Promise<VectorItem[]> {
  const z = roadTileZoom(view.zoom);
  const placeZ = z === 0 && view.zoom >= 4 ? Math.min(8, Math.max(4, Math.round(view.zoom))) : 0;
  const useZ = z || placeZ;
  if (!useZ) return [];
  const template = await vectorTemplate();
  const tiles = z
    ? roadTilesForView(view, box)
    : coveringTiles(box.west, box.south, box.east, box.north, useZ, view.lon, view.lat, 8);
  return fetchVectorTiles(template, tiles, signal);
}

async function loadBuildingItems(box: BBox, view: CameraView, signal: AbortSignal): Promise<VectorItem[]> {
  if (view.zoom < 13 || signal.aborted) return [];
  const template = await vectorTemplate();
  const footprints = await fetchVectorTiles(template, buildingTiles(box, view.lon, view.lat), signal);
  return footprints.filter((item) => item.kind === 'building');
}
