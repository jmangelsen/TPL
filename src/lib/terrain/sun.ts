import { getPosition, getTimes } from 'suncalc';

/** Day, dusk, and night pick a solar event. Hour uses the slider. Now uses the clock. */
export type LightPreset = 'now' | 'day' | 'dusk' | 'night' | 'hour';

export interface SunPose {
  /** Degrees clockwise from north. This is where the light comes from. */
  azimuthDeg: number;
  /** Degrees above the horizon. Negative after sunset. */
  altitudeDeg: number;
  /** MapLibre hillshade illumination direction, 0–360, clockwise from north. */
  hillshadeDirection: number;
  /** Hillshade altitude, 0–90. A low fill stands in once the sun has set. */
  hillshadeAltitude: number;
  /** Deck common-space direction the sunlight travels, unit length. */
  direction: [number, number, number];
}

/** 0 in full day, 1 once the sun is below the horizon. */
export function nightFactor(altitudeDeg: number): number {
  if (altitudeDeg >= 8) return 0;
  if (altitudeDeg <= -4) return 1;
  return (8 - altitudeDeg) / 12;
}

/** Warm band around sunset and sunrise, 0–1. */
export function duskFactor(altitudeDeg: number): number {
  if (altitudeDeg >= 12 || altitudeDeg <= -8) return 0;
  return 1 - Math.abs(altitudeDeg - 1.5) / 10.5;
}

/**
 * The date the sun is computed for.
 * Day, dusk, and night use today's solar noon, sunset, and solar midnight at the camera.
 */
export function effectiveDate(
  preset: LightPreset,
  hour: number,
  lat: number,
  lng: number,
  now = new Date(),
): Date {
  if (preset === 'now') return now;
  if (preset === 'hour') {
    const date = new Date(now);
    const whole = Math.floor(hour);
    const minutes = Math.round((hour - whole) * 60);
    date.setHours(whole, minutes, 0, 0);
    return date;
  }
  const times = getTimes(now, lat, lng);
  if (preset === 'day') return times.solarNoon;
  if (preset === 'dusk') return times.sunset ?? times.dusk ?? now;
  return times.nadir;
}

export function localHour(date: Date): number {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

/**
 * Sun position from suncalc at the camera.
 * Azimuth is degrees clockwise from north (suncalc 2). Deck's light vector points
 * the way the rays travel, opposite that bearing, and downward while the sun is up.
 */
export function sunPose(date: Date, lat: number, lng: number): SunPose {
  const pos = getPosition(date, lat, lng);
  const azimuthDeg = ((pos.azimuth % 360) + 360) % 360;
  const altitudeDeg = pos.altitude;
  const night = altitudeDeg < 0;
  const hillshadeDirection = night ? (azimuthDeg + 180) % 360 : azimuthDeg;
  const hillshadeAltitude = night ? 14 : Math.max(8, Math.min(80, altitudeDeg));
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (Math.max(altitudeDeg, 0.01) * Math.PI) / 180;
  const cosAlt = Math.cos(alt);
  const direction: [number, number, number] = [
    -Math.sin(az) * cosAlt,
    -Math.cos(az) * cosAlt,
    -Math.sin(alt),
  ];
  return { azimuthDeg, altitudeDeg, hillshadeDirection, hillshadeAltitude, direction };
}
