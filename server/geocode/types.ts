export type GeocodeSource = "zcta" | "census" | "photon";

export interface GeocodeHit {
  type: "address";
  id: string;
  label: string;
  sublabel: string;
  /** [longitude, latitude] */
  center: [number, number];
  source: GeocodeSource;
  attribution: string;
  zoom: number;
}

export interface GeocodeResponse {
  results: GeocodeHit[];
  attribution: string;
}
