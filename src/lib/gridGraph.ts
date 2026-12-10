/**
 * Approximate grid-connectivity routing (TPL).
 * Graph built offline by tools/power-tiles/graph.py from HIFLD lines (>=69 kV) + HIFLD substations,
 * with EIA-860 plants attached to the nearest node / line. Lazy-loaded on first route request.
 * LIMITS: connectivity is inferred from geometry (endpoint snapping 300 m, substation merge 600 m),
 * not from utility one-line diagrams; breakers, switching state, DC ties and power-flow direction are unknown.
 */
export interface GraphPlant { id: number; name: string; mw: number; type: string; nodes: number[]; lon: number; lat: number; attachKm: number }
export interface GridGraph {
  nodeLon: Float32Array; nodeLat: Float32Array;
  adjStart: Int32Array; adjNode: Int32Array; adjEdge: Int32Array; // CSR adjacency
  edgeOid: Int32Array; edgeKm: Float32Array; edgeKv: Int16Array;
  oidToEdge: Map<number, number>;
  plantsByNode: Map<number, GraphPlant[]>;
  plantsById: Map<number, GraphPlant>;
  subNode: Record<string, number>;
  params: any;
  built: string | null;
}
/** First-hop lines incident to a set of nodes, and substations on those nodes or the far end of those lines. */
export interface LocalGridTie { lineOids: number[]; substationIds: number[]; nodes: number[] }
export interface RoutePath { plant: GraphPlant; km: number; lineOids: number[]; nodePath: number[]; hops: number }
export interface RouteResult { start: RoutePath | null; largest: RoutePath | null; radiusKm: number; plantsReached: number; reachedMW: number }

let graphPromise: Promise<GridGraph> | null = null;

export function loadGridGraph(): Promise<GridGraph> {
  if (graphPromise) return graphPromise;
  graphPromise = fetch('/data/grid-graph.json').then(r => {
    if (!r.ok) throw new Error('grid-graph.json ' + r.status);
    return r.json();
  }).then((raw: any) => {
    const nN = raw.nodes.length / 2, nE = raw.edges.length / 5;
    const nodeLon = new Float32Array(nN), nodeLat = new Float32Array(nN);
    for (let i = 0; i < nN; i++) { nodeLon[i] = raw.nodes[2 * i]; nodeLat[i] = raw.nodes[2 * i + 1]; }
    const edgeOid = new Int32Array(nE), edgeKm = new Float32Array(nE), edgeKv = new Int16Array(nE);
    const ea = new Int32Array(nE), eb = new Int32Array(nE);
    const deg = new Int32Array(nN + 1);
    const oidToEdge = new Map<number, number>();
    for (let e = 0; e < nE; e++) {
      const o = 5 * e;
      edgeOid[e] = raw.edges[o]; ea[e] = raw.edges[o + 1]; eb[e] = raw.edges[o + 2];
      edgeKm[e] = raw.edges[o + 3] / 10; edgeKv[e] = raw.edges[o + 4];
      oidToEdge.set(edgeOid[e], e);
      deg[ea[e] + 1]++; deg[eb[e] + 1]++;
    }
    for (let i = 0; i < nN; i++) deg[i + 1] += deg[i];
    const adjStart = Int32Array.from(deg), fill = Int32Array.from(deg);
    const adjNode = new Int32Array(2 * nE), adjEdge = new Int32Array(2 * nE);
    for (let e = 0; e < nE; e++) {
      adjNode[fill[ea[e]]] = eb[e]; adjEdge[fill[ea[e]]++] = e;
      adjNode[fill[eb[e]]] = ea[e]; adjEdge[fill[eb[e]]++] = e;
    }
    const plantsByNode = new Map<number, GraphPlant[]>();
    const plantsById = new Map<number, GraphPlant>();
    for (const p of raw.plants) {
      const gp: GraphPlant = { id: p[0], name: p[1], mw: p[2], type: p[3], nodes: p[4], lon: p[5], lat: p[6], attachKm: p[7] };
      plantsById.set(gp.id, gp);
      for (const n of gp.nodes) { const l = plantsByNode.get(n); if (l) l.push(gp); else plantsByNode.set(n, [gp]); }
    }
    return { nodeLon, nodeLat, adjStart, adjNode, adjEdge, edgeOid, edgeKm, edgeKv, oidToEdge, plantsByNode, plantsById, subNode: raw.subs, params: raw.params, built: typeof raw.built === 'string' ? raw.built : null };
  });
  graphPromise.catch(() => { graphPromise = null; });
  return graphPromise;
}

/** Endpoint nodes for a clicked transmission line (by HIFLD OBJECTID). */
export function edgeIndex(g: GridGraph, oid: number): number | undefined { return g.oidToEdge.get(Number(oid)); }
export function nodesForLine(g: GridGraph, oid: number): number[] {
  const e = g.oidToEdge.get(Number(oid));
  if (e === undefined) return [];
  return edgeEnds(g, e);
}
let edgeEndCache: Int32Array | null = null;
function edgeEnds(g: GridGraph, e: number): number[] {
  if (!edgeEndCache) {
    edgeEndCache = new Int32Array(g.edgeOid.length * 2).fill(-1);
    for (let n = 0; n < g.nodeLon.length; n++) {
      for (let k = g.adjStart[n]; k < g.adjStart[n + 1]; k++) {
        const ed = g.adjEdge[k];
        if (edgeEndCache[2 * ed] === -1) edgeEndCache[2 * ed] = n; else if (edgeEndCache[2 * ed] !== n) edgeEndCache[2 * ed + 1] = n;
      }
    }
  }
  const a = edgeEndCache[2 * e], b = edgeEndCache[2 * e + 1];
  return [a, b].filter(x => x >= 0);
}

/** Node for a clicked substation (HIFLD OBJECTID), falling back to the nearest node within 1 km. */
export function nodeForSubstation(g: GridGraph, oid: any, lngLat?: [number, number]): number | null {
  const n = g.subNode[String(oid)];
  if (n !== undefined) return n;
  if (!lngLat) return null;
  return nearestNode(g, lngLat, 1.0);
}
const subsByNodeCache = new WeakMap<GridGraph, Map<number, number[]>>();
function substationsByNode(g: GridGraph): Map<number, number[]> {
  let index = subsByNodeCache.get(g);
  if (index) return index;
  index = new Map();
  for (const [oid, node] of Object.entries(g.subNode)) {
    const id = Number(oid);
    if (!Number.isFinite(id)) continue;
    const list = index.get(node);
    if (list) list.push(id); else index.set(node, [id]);
  }
  subsByNodeCache.set(g, index);
  return index;
}

/**
 * Lines that leave `nodes`, one hop only, plus substations on the attachment nodes and on the
 * far end of those lines. Reusable as the neighborhood step of a later path walk; this does not search.
 */
export function tiesAtNodes(g: GridGraph, nodes: number[]): LocalGridTie {
  const lineOids: number[] = [];
  const seenEdge = new Set<number>();
  const nodeSet = new Set<number>();
  const nN = g.nodeLon.length;
  for (const n of nodes) {
    if (n < 0 || n >= nN) continue;
    nodeSet.add(n);
    for (let k = g.adjStart[n]; k < g.adjStart[n + 1]; k++) {
      const e = g.adjEdge[k];
      if (seenEdge.has(e)) continue;
      seenEdge.add(e);
      lineOids.push(g.edgeOid[e]);
      const far = g.adjNode[k];
      if (far >= 0 && far < nN) nodeSet.add(far);
    }
  }
  const byNode = substationsByNode(g);
  const substationIds: number[] = [];
  const seenSub = new Set<number>();
  for (const n of nodeSet) {
    const ids = byNode.get(n);
    if (!ids) continue;
    for (const id of ids) {
      if (seenSub.has(id)) continue;
      seenSub.add(id);
      substationIds.push(id);
    }
  }
  return { lineOids, substationIds, nodes: [...nodeSet] };
}

/** First-hop lines and substations attached to a plant, by EIA/HIFLD plant id. */
export function tiesForPlant(g: GridGraph, plantId: number, lngLat?: [number, number]): LocalGridTie {
  const plant = g.plantsById.get(plantId);
  let nodes = (plant?.nodes || []).filter(n => n >= 0);
  if (!nodes.length && lngLat) {
    const maxKm = (Number(g.params?.plant_m) || 3000) / 1000;
    const n = nearestNode(g, lngLat, maxKm);
    if (n !== null) nodes = [n];
  }
  return tiesAtNodes(g, nodes);
}

export function nearestNode(g: GridGraph, [lon, lat]: [number, number], maxKm: number): number | null {
  let best = -1, bd = Infinity;
  const kx = 111.32 * Math.cos(lat * Math.PI / 180);
  for (let i = 0; i < g.nodeLon.length; i++) {
    const dx = (g.nodeLon[i] - lon) * kx, dy = (g.nodeLat[i] - lat) * 110.57;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best >= 0 && Math.sqrt(bd) <= maxKm ? best : null;
}

/**
 * Multi-source Dijkstra from the clicked element's node(s), weighted by line length (km).
 * start   = the first plant settled (shortest network distance) - "where power enters near here".
 * largest = the highest-MW plant reachable within radiusKm of network distance.
 */
export function traceRoutes(g: GridGraph, sources: number[], radiusKm = 300, initialEdge?: number): RouteResult {
  const N = g.nodeLon.length;
  const dist = new Float64Array(N).fill(Infinity);
  const prevEdge = new Int32Array(N).fill(-1), prevNode = new Int32Array(N).fill(-1);
  // binary heap of [d, node]
  const hd: number[] = [], hn: number[] = [];
  const push = (d: number, n: number) => {
    let i = hd.length; hd.push(d); hn.push(n);
    while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; [hd[p], hd[i]] = [hd[i], hd[p]]; [hn[p], hn[i]] = [hn[i], hn[p]]; i = p; }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [hd[0], hn[0]];
    const ld = hd.pop()!, ln = hn.pop()!;
    if (hd.length) {
      hd[0] = ld; hn[0] = ln; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < hd.length && hd[l] < hd[m]) m = l; if (r < hd.length && hd[r] < hd[m]) m = r;
        if (m === i) break; [hd[m], hd[i]] = [hd[i], hd[m]]; [hn[m], hn[i]] = [hn[i], hn[m]]; i = m; }
    }
    return top;
  };
  for (const s of sources) { if (s >= 0 && dist[s] > 0) { dist[s] = 0; push(0, s); } }
  let start: { p: GraphPlant; n: number; d: number } | null = null;
  let largest: { p: GraphPlant; n: number; d: number } | null = null;
  const seen = new Set<number>(); let reachedMW = 0;
  while (hd.length) {
    const [d, n] = pop();
    if (d > dist[n]) continue;
    if (d > radiusKm) break;
    const ps = g.plantsByNode.get(n);
    if (ps) for (const p of ps) {
      if (seen.has(p.id)) continue; seen.add(p.id); reachedMW += p.mw;
      if (!start && p.mw > 0) start = { p, n, d };
      if (!largest || p.mw > largest.p.mw) largest = { p, n, d };
    }
    for (let k = g.adjStart[n]; k < g.adjStart[n + 1]; k++) {
      const m = g.adjNode[k], e = g.adjEdge[k];
      const nd = d + g.edgeKm[e];
      if (nd < dist[m]) { dist[m] = nd; prevEdge[m] = e; prevNode[m] = n; push(nd, m); }
    }
  }
  const build = (x: { p: GraphPlant; n: number; d: number } | null): RoutePath | null => {
    if (!x) return null;
    const lineOids: number[] = [], nodePath: number[] = [x.n];
    let n = x.n;
    while (prevEdge[n] >= 0) { lineOids.push(g.edgeOid[prevEdge[n]]); n = prevNode[n]; nodePath.push(n); }
    if (initialEdge !== undefined) lineOids.push(g.edgeOid[initialEdge]);
    return { plant: x.p, km: Math.round(x.d * 10) / 10, lineOids, nodePath: nodePath.reverse(), hops: lineOids.length };
  };
  return { start: build(start), largest: build(largest), radiusKm, plantsReached: seen.size, reachedMW: Math.round(reachedMW) };
}

/** GeoJSON for drawing routes as node-to-node chords (fallback when sub-threshold lines are not in the current tile zoom). */
export function routeGeoJSON(g: GridGraph, r: RouteResult) {
  const feats: any[] = [];
  const add = (p: RoutePath | null, role: string) => {
    if (!p) return;
    const coords = p.nodePath.map(n => [g.nodeLon[n], g.nodeLat[n]]);
    coords.push([p.plant.lon, p.plant.lat]);
    feats.push({ type: 'Feature', properties: { role }, geometry: { type: 'LineString', coordinates: coords } });
    feats.push({ type: 'Feature', properties: { role, name: p.plant.name, label: `${p.plant.name} · ${fmtMW(p.plant.mw)}` }, geometry: { type: 'Point', coordinates: [p.plant.lon, p.plant.lat] } });
  };
  add(r.largest, 'largest');
  add(r.start, 'start');
  return { type: 'FeatureCollection', features: feats };
}
export const fmtMW = (mw: number) => mw >= 1000 ? `${(mw / 1000).toFixed(mw >= 10000 ? 0 : 2)} GW` : `${mw >= 100 ? Math.round(mw).toLocaleString() : mw.toFixed(1)} MW`;
