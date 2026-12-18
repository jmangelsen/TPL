import type { InspectedFeature } from '../../components/map/InfoCard';
import { ecologyCard, readNhd, readNlcd, readNwi, type EcologyKind, type NhdRecord, type NlcdRecord, type NwiRecord } from './report';
import { publicEcologyUrl, type EcologyService } from './sources';

async function fetchService(kind: EcologyService, lng: number, lat: number): Promise<unknown> {
  const local = `/api/ecology?kind=${kind}&lng=${lng}&lat=${lat}`;
  try {
    const res = await fetch(local);
    if (res.ok) return await res.json();
  } catch {
    /* same-origin proxy missing; try the public service */
  }
  const res = await fetch(publicEcologyUrl(kind, lng, lat));
  if (!res.ok) return null;
  return await res.json();
}

export async function enrichEcology(card: InspectedFeature, fetchJson: typeof fetchService = fetchService): Promise<InspectedFeature> {
  const kind = String(card.properties?.ecology || '') as EcologyKind;
  if (kind !== 'wetland' && kind !== 'waterway' && kind !== 'forest') return card;
  const [lng, lat] = card.lngLat;
  const wantNwi = kind === 'wetland' || kind === 'waterway';
  const wantNhd = kind === 'waterway' || kind === 'wetland';
  const wantNlcd = kind === 'forest' || kind === 'wetland';
  const [nwiRaw, nhdRaw, nlcdRaw] = await Promise.all([
    wantNwi ? fetchJson('nwi', lng, lat).catch(() => null) : Promise.resolve(null),
    wantNhd ? fetchJson('nhd', lng, lat).catch(() => null) : Promise.resolve(null),
    wantNlcd ? fetchJson('nlcd', lng, lat).catch(() => null) : Promise.resolve(null),
  ]);
  const nwi: NwiRecord | null = nwiRaw ? readNwi(nwiRaw) : null;
  const nhd: NhdRecord | null = nhdRaw ? readNhd(nhdRaw) : null;
  const nlcd: NlcdRecord | null = nlcdRaw ? readNlcd(nlcdRaw) : null;
  const next = ecologyCard({
    kind,
    lng,
    lat,
    screen: card.screenPoint,
    mappedName: card.title,
    mappedClass: typeof card.properties?.mappedClass === 'string' ? card.properties.mappedClass : null,
    mappedSource: typeof card.properties?.mappedSource === 'string' ? card.properties.mappedSource : 'OpenStreetMap',
    mappedDate: null,
    nwi,
    nhd,
    nlcd,
  });
  return { ...next, screenPoint: card.screenPoint, pinned: true };
}
