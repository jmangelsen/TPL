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
 * MapLibre pitch is degrees from nadir (0 = straight down, 68 = 22° below
 * horizontal). Cesium camera pitch is radians from horizontal
 * (-90° = straight down). The mapping is -(90 - pitch).
 */
export function mapPitchToCesiumDegrees(mapPitchDeg: number): number {
  const fromHorizontal = -(90 - mapPitchDeg);
  return Math.min(CESIUM_PITCH_MAX_DEG, Math.max(CESIUM_PITCH_MIN_DEG, fromHorizontal));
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
  const pitch = Math.min(85, Math.max(0, pose.pitchDeg + 90));
  return {
    lon: pose.targetLon,
    lat: pose.targetLat,
    zoom: zoomForDistance(pose.range, pose.targetLat, viewportHeight),
    pitch,
    bearing: ((pose.headingDeg % 360) + 360) % 360,
  };
}
