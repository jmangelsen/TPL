/**
 * Rock faces from USGS 3DEP elevation. Gentle ground stays transparent so the
 * night land color, forest, and wetland stay visible. Steep faces take a stone
 * shade. The elevation is blurred just enough to drop street and roof bumps.
 */
import zlib from 'node:zlib';

const NODATA_LOW = -1000;
const NODATA_HIGH = 9000;

export function decodeElevationTiff(buf: Buffer): { width: number; height: number; values: Float32Array } {
  if (buf.length < 8 || buf[0] !== 0x49 || buf[1] !== 0x49) throw new Error('elevation tiff');
  const ifd = buf.readUInt32LE(4);
  const count = buf.readUInt16LE(ifd);
  const tags = new Map<number, { type: number; count: number; value: number }>();
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12;
    tags.set(buf.readUInt16LE(at), {
      type: buf.readUInt16LE(at + 2),
      count: buf.readUInt32LE(at + 4),
      value: buf.readUInt32LE(at + 8),
    });
  }
  const width = tags.get(256)?.value ?? 0;
  const height = tags.get(257)?.value ?? 0;
  const bits = tags.get(258)?.value ?? 0;
  const compression = tags.get(259)?.value ?? 1;
  const sample = tags.get(339)?.value ?? 1;
  if (!width || !height || bits !== 32 || compression !== 1 || sample !== 3) throw new Error('elevation format');
  const values = new Float32Array(width * height);
  const tileW = tags.get(322)?.value;
  const tileH = tags.get(323)?.value;
  if (tileW && tileH) {
    const offsets = readLongs(buf, tags.get(324));
    const across = Math.ceil(width / tileW);
    for (let tile = 0; tile < offsets.length; tile++) {
      const originX = (tile % across) * tileW;
      const originY = Math.floor(tile / across) * tileH;
      const start = offsets[tile];
      for (let row = 0; row < tileH; row++) {
        const y = originY + row;
        if (y >= height) break;
        for (let col = 0; col < tileW; col++) {
          const x = originX + col;
          if (x >= width) break;
          values[y * width + x] = buf.readFloatLE(start + (row * tileW + col) * 4);
        }
      }
    }
    return { width, height, values };
  }
  const strip = tags.get(273)?.value;
  if (strip == null) throw new Error('elevation pixels');
  for (let i = 0; i < values.length; i++) values[i] = buf.readFloatLE(strip + i * 4);
  return { width, height, values };
}

function readLongs(buf: Buffer, tag: { type: number; count: number; value: number } | undefined): number[] {
  if (!tag) return [];
  if (tag.count === 1) return [tag.value];
  const out: number[] = [];
  for (let i = 0; i < tag.count; i++) out.push(buf.readUInt32LE(tag.value + i * 4));
  return out;
}

function valid(z: number): boolean {
  return Number.isFinite(z) && z > NODATA_LOW && z < NODATA_HIGH;
}

function blur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0) return values;
  const tmp = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const xx = Math.min(width - 1, Math.max(0, x + dx));
        const z = values[y * width + xx];
        if (!valid(z)) continue;
        sum += z;
        n += 1;
      }
      tmp[y * width + x] = n ? sum / n : values[y * width + x];
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = Math.min(height - 1, Math.max(0, y + dy));
        const z = tmp[yy * width + x];
        if (!valid(z)) continue;
        sum += z;
        n += 1;
      }
      out[y * width + x] = n ? sum / n : tmp[y * width + x];
    }
  }
  return out;
}

export function rockFaceRgba(
  elev: Float32Array,
  width: number,
  height: number,
  pad: number,
  outSize: number,
  metersPerPx: number,
): Uint8Array {
  const smooth = blur(elev, width, height, 4);
  const rgba = new Uint8Array(outSize * outSize * 4);
  const at = (x: number, y: number) => smooth[y * width + x];
  const azimuth = (315 * Math.PI) / 180;
  const altitude = (42 * Math.PI) / 180;
  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      const sx = x + pad;
      const sy = y + pad;
      const z = at(sx, sy);
      const i = (y * outSize + x) * 4;
      if (!valid(z) || sx < 1 || sy < 1 || sx >= width - 1 || sy >= height - 1) continue;
      const dzdx = (at(sx + 1, sy) - at(sx - 1, sy)) / (2 * metersPerPx);
      const dzdy = (at(sx, sy + 1) - at(sx, sy - 1)) / (2 * metersPerPx);
      if (!Number.isFinite(dzdx) || !Number.isFinite(dzdy)) continue;
      const slope = Math.atan(Math.hypot(dzdx, dzdy)) * (180 / Math.PI);
      if (slope < 18) continue;
      const slopeRad = Math.atan(Math.hypot(dzdx, dzdy));
      const shade = Math.max(0, Math.min(1,
        Math.sin(altitude) * Math.cos(slopeRad)
        + Math.cos(altitude) * Math.sin(slopeRad)
        * Math.cos(azimuth - Math.atan2(dzdy, -dzdx)),
      ));
      const alpha = Math.round(Math.min(230, ((slope - 18) / 18) * 230));
      rgba[i] = Math.round(36 + shade * 98);
      rgba[i + 1] = Math.round(32 + shade * 78);
      rgba[i + 2] = Math.round(28 + shade * 62);
      rgba[i + 3] = alpha;
    }
  }
  return rgba;
}

export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, row + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
