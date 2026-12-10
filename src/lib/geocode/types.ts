export type GeocodeSource = "zcta" | "census" | "photon";

export interface AddressSuggestion {
  type: "address";
  id: string;
  label: string;
  sublabel: string;
  center: [number, number];
  source: GeocodeSource;
  attribution: string;
  zoom: number;
}

export function isAddressSuggestion(value: { type: string }): value is AddressSuggestion {
  return value.type === "address";
}
