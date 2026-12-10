import type { Request, Response, NextFunction } from "express";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 40;
const hits = new Map<string, number[]>();

function clientKey(req: Request) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

/** In-memory limit so the Census and Photon upstreams are not hammered. */
export function limitGeocode(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  const key = clientKey(req);
  const recent = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    res.setHeader("Retry-After", "30");
    res.status(429).json({ error: "Too many geocode requests. Try again shortly.", results: [] });
    return;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [ip, times] of hits) {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(ip);
    }
  }
  next();
}
