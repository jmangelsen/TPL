import type { InspectedFeature } from '../../components/map/InfoCard';
import { ecologyCard, preferCover, readNhd, readNlcd, readNwi, type EcologyKind, type NhdRecord, type NlcdRecord, type NwiRecord } from './report';
import { publicEcologyUrl, type EcologyService } from './sources';

function publishedHit(kind: EcologyService, payload: unknown): boolean {
  if (!payload) return false;
  if (kind === 'nlcd') return readNlcd(payload).code != null;
  if (kind === 'nwi') {
    const row = readNwi(payload);
    return row.code != null || row.type != null;
  }
  const row = readNhd(payload);
  return row.name != null || row.ftype != null;
}

async function fetchOnce(kind: EcologyService, lng: number, lat: number): Promise<unknown> {
  const local = `/api/ecology?kind=${kind}&lng=${lng}&lat=${lat}`;
  // The proxy and the public service run together. A hung proxy must not
  // hold the card on Loading after the public service has already answered.
  const init = () => ({ signal: AbortSignal.timeout(14000), priority: 'high' }) as RequestInit;
  const read = async (url: string): Promise<unknown> => {
    try {
      const res = await fetch(url, init());
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };
  const hops = [read(local), read(publicEcologyUrl(kind, lng, lat))];
  return await new Promise((resolve) => {
    let open = hops.length;
    let settled = false;
    for (const hop of hops) {
      void hop.then((value) => {
        if (!settled && publishedHit(kind, value)) {
          settled = true;
          resolve(value);
          return;
        }
        open -= 1;
        if (!settled && open === 0) resolve(null);
      });
    }
  });
}

/** Phone and desktop share this fetch. A miss is retried before a field is called unpublished. */
async function fetchService(kind: EcologyService, lng: number, lat: number): Promise<unknown> {
  let last: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    last = await fetchOnce(kind, lng, lat);
    if (publishedHit(kind, last)) return last;
    if (attempt < 1) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return last;
}

export async function enrichEcology(card: InspectedFeature, fetchJson: typeof fetchService = fetchService): Promise<InspectedFeature> {
  const kind = String(card.properties?.ecology || '') as EcologyKind;
  if (kind !== 'wetland' && kind !== 'waterway' && kind !== 'forest') return card;
  const [lng, lat] = card.lngLat;
  const wantNwi = kind === 'wetland' || kind === 'waterway';
  const wantNhd = kind === 'waterway' || kind === 'wetland';
  const wantNlcd = kind === 'forest' || kind === 'wetland' || kind === 'waterway';
  const [nwiRaw, nhdRaw, nlcdRaw] = await Promise.all([
    wantNwi ? fetchJson('nwi', lng, lat).catch(() => null) : Promise.resolve(null),
    wantNhd ? fetchJson('nhd', lng, lat).catch(() => null) : Promise.resolve(null),
    wantNlcd ? fetchJson('nlcd', lng, lat).catch(() => null) : Promise.resolve(null),
  ]);
  const nwi: NwiRecord | null = nwiRaw ? readNwi(nwiRaw) : null;
  const nhd: NhdRecord | null = nhdRaw ? readNhd(nhdRaw) : null;
  let nlcd: NlcdRecord | null = nlcdRaw ? readNlcd(nlcdRaw) : null;
  const developed = nlcd?.code != null && nlcd.code >= 21 && nlcd.code <= 24;
  if (wantNlcd && (kind === 'waterway' || kind === 'wetland') && (nlcd?.code == null || developed)) {
    const offsets: [number, number][] = [[0.00035, 0], [-0.00035, 0], [0, 0.00035], [0, -0.00035]];
    const around = await Promise.all(offsets.map(([dx, dy]) => fetchJson('nlcd', lng + dx, lat + dy).catch(() => null)));
    nlcd = preferCover(kind, [nlcd ?? { code: null, label: null }, ...around.map((row) => readNlcd(row))]);
  }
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
