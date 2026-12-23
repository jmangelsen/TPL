export type VisualFilters = {
  glow: number;
  labelScale: number;
  labelDensity: number;
  terrainShade: number;
  buildingShade: number;
  atmosphere: number;
  contrast: number;
};

export const DEFAULT_VISUAL_FILTERS: VisualFilters = {
  glow: 1,
  labelScale: 1,
  labelDensity: 1,
  terrainShade: 1,
  buildingShade: 1,
  atmosphere: 1,
  contrast: 1,
};

const LIMITS: Record<keyof VisualFilters, [number, number]> = {
  glow: [0.4, 1.6],
  labelScale: [0.7, 1.6],
  labelDensity: [0.5, 1.6],
  terrainShade: [0.4, 1.6],
  buildingShade: [0.5, 1.5],
  atmosphere: [0.2, 1.6],
  contrast: [0.85, 1.35],
};

let state: VisualFilters = { ...DEFAULT_VISUAL_FILTERS };
const listeners = new Set<() => void>();

export function getVisualFilters(): VisualFilters {
  return state;
}

export function clampVisualFilter<K extends keyof VisualFilters>(key: K, value: number): number {
  const [min, max] = LIMITS[key];
  if (!Number.isFinite(value)) return DEFAULT_VISUAL_FILTERS[key];
  return Math.min(max, Math.max(min, value));
}

export function setVisualFilters(patch: Partial<VisualFilters>): void {
  const next = { ...state };
  for (const key of Object.keys(patch) as (keyof VisualFilters)[]) {
    const value = patch[key];
    if (value == null) continue;
    next[key] = clampVisualFilter(key, value);
  }
  state = next;
  for (const listener of listeners) listener();
}

export function subscribeVisualFilters(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Right-click opened at this time. A map click in the same gesture is not an inspect. */
let contextMenuAt = 0;

export function noteContextMenuOpened(now = Date.now()): void {
  contextMenuAt = now;
}

export function contextMenuOpenedAt(): number {
  return contextMenuAt;
}

export function glowRgba(rgb: [number, number, number, number]): [number, number, number, number] {
  const glow = state.glow;
  if (Math.abs(glow - 1) < 0.01) return rgb;
  const lift = (glow - 1) * 36;
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] + lift))),
    Math.max(0, Math.min(255, Math.round(rgb[1] + lift * 0.65))),
    Math.max(0, Math.min(255, Math.round(rgb[2] + lift * 0.3))),
    rgb[3],
  ];
}

export function shadeAmbient(ambient: number): number {
  const shade = state.buildingShade;
  if (Math.abs(shade - 1) < 0.01) return ambient;
  return Math.max(0.05, Math.min(1, ambient * shade));
}

export function labelGapScale(): number {
  const density = state.labelDensity;
  if (!Number.isFinite(density) || density <= 0) return 1;
  return 1 / density;
}
