/**
 * PMTiles v3 writer for a modest set of gzipped vector tiles.
 * The root directory stays inside the first 16 KiB. Larger catalogs spill
 * into leaf directories. Tiles are clustered by Hilbert id.
 */

import { gzipSync } from 'node:zlib';
import { zxyToTileId } from 'pmtiles';

export type TileBlob = {
  z: number;
  x: number;
  y: number;
  bytes: Uint8Array;
};

export type ArchiveMeta = {
  name: string;
  description: string;
  attribution: string;
  vectorLayers: { id: string; fields: Record<string, string> }[];
  extra?: Record<string, unknown>;
};

type Entry = { tileId: number; offset: number; length: number; runLength: number };

export function writePmtiles(tiles: TileBlob[], meta: ArchiveMeta): Buffer {
  const present = tiles.filter((tile) => tile.bytes.length > 0);
  if (!present.length) throw new Error('no tiles to archive');
  const gzipped = present.map((tile) => ({
    tileId: zxyToTileId(tile.z, tile.x, tile.y),
    z: tile.z,
    bytes: gzipSync(tile.bytes),
  }));
  gzipped.sort((a, b) => a.tileId - b.tileId);

  let west = 180;
  let east = -180;
  let south = 90;
  let north = -90;
  let minZoom = 30;
  let maxZoom = 0;
  for (const tile of present) {
    minZoom = Math.min(minZoom, tile.z);
    maxZoom = Math.max(maxZoom, tile.z);
    const bounds = tileBounds(tile.z, tile.x, tile.y);
    west = Math.min(west, bounds.west);
    east = Math.max(east, bounds.east);
    south = Math.min(south, bounds.south);
    north = Math.max(north, bounds.north);
  }

  const tileEntries: Entry[] = [];
  const tileParts: Buffer[] = [];
  let cursor = 0;
  for (const tile of gzipped) {
    tileEntries.push({ tileId: tile.tileId, offset: cursor, length: tile.bytes.length, runLength: 1 });
    tileParts.push(Buffer.from(tile.bytes));
    cursor += tile.bytes.length;
  }
  const tileData = Buffer.concat(tileParts);

  const leafSize = 800;
  const leaves: Buffer[] = [];
  const rootEntries: Entry[] = [];
  if (gzipSync(encodeDirectory(tileEntries)).length <= 16000) {
    rootEntries.push(...tileEntries);
  } else {
    let leafCursor = 0;
    for (let i = 0; i < tileEntries.length; i += leafSize) {
      const chunk = tileEntries.slice(i, i + leafSize);
      const leaf = gzipSync(encodeDirectory(chunk));
      rootEntries.push({ tileId: chunk[0].tileId, offset: leafCursor, length: leaf.length, runLength: 0 });
      leaves.push(leaf);
      leafCursor += leaf.length;
    }
  }
  const root = gzipSync(encodeDirectory(rootEntries));
  if (root.length > 16257) throw new Error(`root directory is ${root.length} bytes`);

  const metadata = gzipSync(Buffer.from(JSON.stringify({
    name: meta.name,
    description: meta.description,
    attribution: meta.attribution,
    type: 'overlay',
    version: '1.0.0',
    vector_layers: meta.vectorLayers.map((layer) => ({ id: layer.id, fields: layer.fields })),
    ...meta.extra,
  })));
  const leafData = leaves.length ? Buffer.concat(leaves) : Buffer.alloc(0);

  const header = Buffer.alloc(127);
  const rootOffset = 127;
  const metaOffset = rootOffset + root.length;
  const leafOffset = metaOffset + metadata.length;
  const tileOffset = leafOffset + leafData.length;
  writeHeader(header, {
    rootOffset,
    rootLength: root.length,
    metaOffset,
    metaLength: metadata.length,
    leafOffset,
    leafLength: leafData.length,
    tileOffset,
    tileLength: tileData.length,
    addressed: tileEntries.reduce((sum, entry) => sum + entry.runLength, 0),
    entries: tileEntries.length,
    contents: tileEntries.length,
    minZoom,
    maxZoom,
    west,
    south,
    east,
    north,
  });
  return Buffer.concat([header, root, metadata, leafData, tileData]);
}

function writeHeader(buf: Buffer, h: {
  rootOffset: number;
  rootLength: number;
  metaOffset: number;
  metaLength: number;
  leafOffset: number;
  leafLength: number;
  tileOffset: number;
  tileLength: number;
  addressed: number;
  entries: number;
  contents: number;
  minZoom: number;
  maxZoom: number;
  west: number;
  south: number;
  east: number;
  north: number;
}): void {
  buf.write('PMTiles', 0, 'utf8');
  buf.writeUInt8(3, 7);
  buf.writeBigUInt64LE(BigInt(h.rootOffset), 8);
  buf.writeBigUInt64LE(BigInt(h.rootLength), 16);
  buf.writeBigUInt64LE(BigInt(h.metaOffset), 24);
  buf.writeBigUInt64LE(BigInt(h.metaLength), 32);
  buf.writeBigUInt64LE(BigInt(h.leafOffset), 40);
  buf.writeBigUInt64LE(BigInt(h.leafLength), 48);
  buf.writeBigUInt64LE(BigInt(h.tileOffset), 56);
  buf.writeBigUInt64LE(BigInt(h.tileLength), 64);
  buf.writeBigUInt64LE(BigInt(h.addressed), 72);
  buf.writeBigUInt64LE(BigInt(h.entries), 80);
  buf.writeBigUInt64LE(BigInt(h.contents), 88);
  buf.writeUInt8(1, 96);
  buf.writeUInt8(2, 97);
  buf.writeUInt8(2, 98);
  buf.writeUInt8(1, 99);
  buf.writeUInt8(h.minZoom, 100);
  buf.writeUInt8(h.maxZoom, 101);
  writeLonLat(buf, 102, h.west, h.south);
  writeLonLat(buf, 110, h.east, h.north);
  buf.writeUInt8(h.minZoom, 118);
  writeLonLat(buf, 119, (h.west + h.east) / 2, (h.south + h.north) / 2);
}

function writeLonLat(buf: Buffer, offset: number, lon: number, lat: number): void {
  buf.writeInt32LE(Math.round(lon * 1e7), offset);
  buf.writeInt32LE(Math.round(lat * 1e7), offset + 4);
}

function encodeDirectory(entries: Entry[]): Buffer {
  const parts: Buffer[] = [varint(entries.length)];
  let last = 0;
  for (const entry of entries) {
    parts.push(varint(entry.tileId - last));
    last = entry.tileId;
  }
  for (const entry of entries) parts.push(varint(entry.runLength));
  for (const entry of entries) parts.push(varint(entry.length));
  let next = 0;
  entries.forEach((entry, index) => {
    if (index > 0 && entry.offset === next) parts.push(varint(0));
    else parts.push(varint(entry.offset + 1));
    next = entry.offset + entry.length;
  });
  return Buffer.concat(parts);
}

function varint(value: number): Buffer {
  const bytes: number[] = [];
  let n = value;
  while (n > 127) {
    bytes.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  bytes.push(n & 0x7f);
  return Buffer.from(bytes);
}

function tileBounds(z: number, x: number, y: number): { west: number; south: number; east: number; north: number } {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = tileLat(y, n);
  const south = tileLat(y + 1, n);
  return { west, south, east, north };
}

function tileLat(y: number, n: number): number {
  const merc = Math.PI * (1 - (2 * y) / n);
  return (Math.atan(Math.sinh(merc)) * 180) / Math.PI;
}
