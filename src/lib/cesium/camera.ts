/**
 * MapLibre camera links → Cesium look-at.
 *
 * ?cam=lon,lat,zoom,pitch,bearing is the point on the ground, not the camera.
 * Pitch 0 looks straight down. Cesium pitch is -90 in that pose.
 * Heading matches bearing: 0 north, clockwise.
 *
 * The vertical field of view is MapLibre's (2 * atan(1/3)), so a zoom shows
 * the same ground height it does on the MapLibre map.
 */

import type { CameraView } from '../map/cameraLink';

export const EARTH_RADIUS_M = 6378137;
export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;
export const MAP_TILE_SIZE = 512;
/** Radians. Matches MapLibre's default vertical FOV. */
export const MAP_FOV_RAD = 2 * Math.atan(1 / 3);

export function metersPerPixel(zoom: number, latDeg: number): number {
  const lat = (latDeg * Math.PI) / 180;
  return (EARTH_CIRCUMFERENCE_M * Math.cos(lat)) / (MAP_TILE_SIZE * 2 ** zoom);
}

/** Distance from the camera to the ground target, in meters. */
export function distanceForZoom(zoom: number, latDeg: number, viewportHeight: number): number {
  return 1.5 * Math.max(1, viewportHeight) * metersPerPixel(zoom, latDeg);
}

export function zoomForDistance(distance: number, latDeg: number, viewportHeight: number): number {
  const mpp = Math.max(1e-9, distance) / (1.5 * Math.max(1, viewportHeight));
  const lat = (latDeg * Math.PI) / 180;
  return Math.log2((EARTH_CIRCUMFERENCE_M * Math.cos(lat)) / (MAP_TILE_SIZE * mpp));
}

export function offsetLngLat(lng: number, lat: number, bearingDeg: number, distanceM: number): { lng: number; lat: number } {
  if (distanceM < 0.01) return { lng, lat };
  const br = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;
  const dr = distanceM / EARTH_RADIUS_M;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(br));
  const lng2 = lng1 + Math.atan2(
    Math.sin(br) * Math.sin(dr) * Math.cos(lat1),
    Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2),
  );
  return { lng: (lng2 * 180) / Math.PI, lat: (lat2 * 180) / Math.PI };
}

export type CesiumPose = {
  targetLon: number;
  targetLat: number;
  /** Meters above the target ground point. */
  heightAboveTarget: number;
  /** Meters from the camera to the target. */
  range: number;
  /** Degrees from horizontal. -90 looks straight down. */
  pitchDeg: number;
  /** Degrees clockwise from north. */
  headingDeg: number;
  cameraLon: number;
  cameraLat: number;
};

/** Cesium pitch stays a little off nadir and a little below the horizon. */
export const CESIUM_PITCH_MIN_DEG = -89;
export const CESIUM_PITCH_MAX_DEG = -5;

/**
 * Share of the frame that sits above the geometric horizon at MapLibre pitch 68.
 * MapLibre's own FOV (kept below) puts a raw 22° depression about 4° under the
 * horizon, so the Front Range never enters the frame. The curve lifts oblique
 * pitches until that strip is sky, and it stays strictly monotonic so a URL
 * pitch round-trips.
 */
export const HORIZON_SKY_FRACTION = 0.175;
const HORIZON_PITCH = 68;
const HORIZON_PITCH_END = 85;

function fovDegrees(): number {
  return (MAP_FOV_RAD * 180) / Math.PI;
}

/** Cesium pitch, degrees from horizontal, that puts the horizon `fraction` down from the top. */
export function pitchForHorizonFraction(fraction: number): number {
  const fov = fovDegrees();
  return -(fov / 2 - fraction * fov);
}

/**
 * Fraction of the viewport above the geometric horizon. Negative when the
 * whole frame is still ground.
 */
export function horizonSkyFraction(pitchDeg: number): number {
  const fov = fovDegrees();
  return (pitchDeg + fov / 2) / fov;
}

/**
 * MapLibre pitch is degrees from nadir (0 = straight down). Cesium pitch is
 * degrees from horizontal (-90 = straight down). Pitch 0 stays nadir. Pitch 68
 * looks high enough that the horizon sits 17.5% down the frame. Pitch 85 stays
 * just below the horizon.
 */
export function mapPitchToCesiumDegrees(mapPitchDeg: number): number {
  const map = Math.min(HORIZON_PITCH_END, Math.max(0, mapPitchDeg));
  const atHorizon = pitchForHorizonFraction(HORIZON_SKY_FRACTION);
  if (map <= HORIZON_PITCH) {
    const t = map / HORIZON_PITCH;
    return CESIUM_PITCH_MIN_DEG + (atHorizon - CESIUM_PITCH_MIN_DEG) * t;
  }
  const t = (map - HORIZON_PITCH) / (HORIZON_PITCH_END - HORIZON_PITCH);
  return atHorizon + (CESIUM_PITCH_MAX_DEG - atHorizon) * t;
}

/** Inverse of {@link mapPitchToCesiumDegrees}. URL pitch stays the number the link was opened with. */
export function cesiumDegreesToMapPitch(pitchDeg: number): number {
  const atHorizon = pitchForHorizonFraction(HORIZON_SKY_FRACTION);
  const pitch = Math.min(CESIUM_PITCH_MAX_DEG, Math.max(CESIUM_PITCH_MIN_DEG, pitchDeg));
  if (pitch <= atHorizon) {
    const t = (pitch - CESIUM_PITCH_MIN_DEG) / (atHorizon - CESIUM_PITCH_MIN_DEG);
    return t * HORIZON_PITCH;
  }
  const t = (pitch - atHorizon) / (CESIUM_PITCH_MAX_DEG - atHorizon);
  return HORIZON_PITCH + t * (HORIZON_PITCH_END - HORIZON_PITCH);
}

export function cesiumPitchRadians(mapPitchDeg: number): number {
  return (mapPitchToCesiumDegrees(mapPitchDeg) * Math.PI) / 180;
}

export function viewToPose(view: CameraView, viewportHeight: number): CesiumPose {
  const pitchDeg = mapPitchToCesiumDegrees(view.pitch);
  const pitchFromNadir = ((pitchDeg + 90) * Math.PI) / 180;
  const range = distanceForZoom(view.zoom, view.lat, viewportHeight);
  const heightAboveTarget = range * Math.cos(pitchFromNadir);
  const ground = range * Math.sin(pitchFromNadir);
  const camera = offsetLngLat(view.lon, view.lat, view.bearing + 180, ground);
  return {
    targetLon: view.lon,
    targetLat: view.lat,
    heightAboveTarget,
    range,
    pitchDeg,
    headingDeg: ((view.bearing % 360) + 360) % 360,
    cameraLon: camera.lng,
    cameraLat: camera.lat,
  };
}

export function poseToView(pose: CesiumPose, viewportHeight: number): CameraView {
  const pitch = Math.min(85, Math.max(0, cesiumDegreesToMapPitch(pose.pitchDeg)));
  return {
    lon: pose.targetLon,
    lat: pose.targetLat,
    zoom: zoomForDistance(pose.range, pose.targetLat, viewportHeight),
    pitch,
    bearing: ((pose.headingDeg % 360) + 360) % 360,
  };
}
