/** Shared ramp for the watershed choropleth. Same stops drive the legend. */
export const NO_DATA_COLOR = '#4e5458';

export const SHARE_STOPS: { at: number; color: string; label: string }[] = [
  { at: 0, color: '#10262c', label: '0%' },
  { at: 0.2, color: '#1a5c68', label: '20%' },
  { at: 0.45, color: '#1f8f92', label: '45%' },
  { at: 0.7, color: '#3ecfb8', label: '70%' },
  { at: 1, color: '#d9fff4', label: '100%' },
];

export const ECHO_POINT_COLOR = '#F2B134';

export const HUC_SOURCE = 'tpl-huc-pollution';
export const ECHO_SOURCE = 'tpl-echo-violations';
export const HUC_FILL_ID = 'tpl-huc-pollution-fill';
export const HUC_LINE_ID = 'tpl-huc-pollution-line';
export const ECHO_LAYER_ID = 'tpl-echo-violations';

export function shareFillColor(hasField: string, shareField: string): any {
  return [
    'case',
    ['==', ['get', hasField], 1],
    ['interpolate', ['linear'], ['get', shareField], ...SHARE_STOPS.flatMap((s) => [s.at, s.color])],
    NO_DATA_COLOR,
  ];
}
