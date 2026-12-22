import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import cron from "node-cron";
import { Parser } from "json2csv";
import { initializeApp } from "firebase/app";
import { getFirestore, collection, doc, setDoc, getDocs, query, where, limit, deleteDoc, writeBatch, getDoc } from "firebase/firestore";
import admin from "firebase-admin";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import cors from "cors";
import { geocodeRouter } from "./server/geocode/router.ts";
import { testFitRouter } from "./server/testfit/adminGate.ts";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import zlib from "zlib";
import firebaseConfig from "./firebase-applet-config.json" with { type: "json" };
import { mountLiveFeeds } from "./server/live/index.ts";
import { decodeElevationTiff, encodeRgbaPng, rockFaceRgba } from "./src/lib/terrain/rockFace.ts";
import { subscriberFields } from "./server/subscriberFields.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local env before any key is read. .env.local overrides .env. Missing files are ignored.
// NEWSAPI_KEY, SMTP_*, and the other deployment vars come from the environment only — nothing is hard-coded.
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, ".env.local"), override: true });

// Initialize Firebase Client SDK
const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Initialize Firebase Admin
if (!admin.apps.length) {
  admin.initializeApp({
    projectId: firebaseConfig.projectId
  });
}
const dbAdmin = getAdminFirestore(admin.app(), firebaseConfig.firestoreDatabaseId);

// NewsAPI key comes from the environment only (set NEWSAPI_KEY; NEWSAPI_API_KEY is still read for
// existing deployments). No key is hard-coded here.
const NEWSAPI_API_KEY = process.env.NEWSAPI_KEY || process.env.NEWSAPI_API_KEY || "";
const NEWSAPI_BASE_URL = process.env.NEWSAPI_BASE_URL || "https://newsapi.org/v2";

async function fetchCompanyNews(companyId: string, query: string, fromHours = 48, pageSize = 20) {
  try {
    const fromDate = new Date(Date.now() - fromHours * 60 * 60 * 1000).toISOString();
    const url = `${NEWSAPI_BASE_URL}/everything?q=${encodeURIComponent(query)}&language=en&sortBy=publishedAt&pageSize=${pageSize}&from=${fromDate}`;
    
    const response = await fetch(url, {
      headers: { 'X-Api-Key': NEWSAPI_API_KEY }
    });

    if (!response.ok) {
      console.error(`NewsAPI error for ${companyId}:`, await response.text());
      return [];
    }

    const data = await response.json();
    return data.articles.map((article: any) => ({
      headline: article.title,
      source: article.source.name,
      url: article.url,
      publishedAt: article.publishedAt,
      summary: (article.description || article.content || '').substring(0, 200).replace(/<[^>]*>?/gm, ''),
    }));
  } catch (error) {
    console.error(`Failed to fetch news for ${companyId}:`, error);
    return [];
  }
}

async function refreshCompanyNews() {
  console.log("Starting Company News refresh job...");
  try {
    // Dynamically import to get the latest config
    const { companies } = await import('./src/lib/marketTrackerData.ts');
    
    let opCount = 0;
    let batch = writeBatch(db);

    for (const company of companies) {
      if (!company.newsQuery) continue;
      
      const articles = await fetchCompanyNews(company.slug, company.newsQuery, 48, 20);
      console.log(`Fetched ${articles.length} articles for ${company.slug}`);

      for (const article of articles) {
        if (!article.url) continue;
        const urlHash = crypto.createHash('md5').update(article.url).digest('hex');
        const docId = `${company.slug}_${urlHash}`;
        
        // Use dbAdmin to write
        await dbAdmin.collection('company_news').doc(docId).set({
          companyId: company.slug,
          ...article,
          createdAt: new Date().toISOString()
        }, { merge: true });
        
        opCount++;
      }
      
      // Simple delay to respect rate limits
      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    // Cleanup old news (> 10 days)
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const oldNewsSnapshot = await dbAdmin.collection('company_news').where('publishedAt', '<', tenDaysAgo).get();
    if (!oldNewsSnapshot.empty) {
      let deleteBatch = dbAdmin.batch();
      let deleteCount = 0;
      for (const document of oldNewsSnapshot.docs) {
        deleteBatch.delete(document.ref);
        deleteCount++;
        if (deleteCount >= 400) {
          await deleteBatch.commit();
          deleteBatch = dbAdmin.batch();
          deleteCount = 0;
        }
      }
      if (deleteCount > 0) {
        await deleteBatch.commit();
      }
      console.log(`Deleted ${oldNewsSnapshot.size} old news articles.`);
    }

    console.log("Company News refresh job completed.");
  } catch (error) {
    console.error("Error in refreshCompanyNews job:", error);
  }
}

export function createApiApp() {
  const app = express();

  app.use(express.json());
  
  // Enable CORS for all origins to allow external fetch, curl, and AI tools
  app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'User-Agent', 'Accept']
  }));

  // National GeoJSON is several megabytes uncompressed. Gzip it when the browser asks.
  const gzipCache = new Map<string, Buffer>();
  app.get(/^\/data\/[^/]+\.(json|geojson)$/, (req, res, next) => {
    const rel = req.path.replace(/^\//, "");
    const filePath = [path.join(__dirname, "public", rel), path.join(__dirname, "dist", rel)].find((candidate) => fs.existsSync(candidate));
    if (!filePath) {
      next();
      return;
    }
    const accept = String(req.headers["accept-encoding"] || "");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Content-Type", req.path.endsWith(".geojson") ? "application/geo+json" : "application/json");
    res.setHeader("Cache-Control", "public, max-age=3600");
    if (!/\bgzip\b/.test(accept)) {
      res.sendFile(filePath);
      return;
    }
    let packed = gzipCache.get(filePath);
    if (!packed) {
      packed = zlib.gzipSync(fs.readFileSync(filePath));
      gzipCache.set(filePath, packed);
    }
    res.setHeader("Content-Encoding", "gzip");
    res.send(packed);
  });

  // Basic Security Headers (LLM/Bot friendly, iframe friendly)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // API Routes
  app.use("/api/geocode", geocodeRouter());
  app.get("/api/ecology", async (req, res) => {
    const kind = String(req.query.kind || "");
    const lng = Number(req.query.lng);
    const lat = Number(req.query.lat);
    if (kind !== "nwi" && kind !== "nhd" && kind !== "nlcd" && kind !== "nwi-overlay") {
      res.status(400).json({ error: "kind" });
      return;
    }
    try {
      const { publicEcologyUrl, wetlandOverlayUrl } = await import("./src/lib/ecology/sources.ts");
      let upstreamUrl = "";
      if (kind === "nwi-overlay") {
        const west = Number(req.query.west);
        const south = Number(req.query.south);
        const east = Number(req.query.east);
        const north = Number(req.query.north);
        const finite = [west, south, east, north].every((value) => Number.isFinite(value));
        const small = east > west && north > south && east - west <= 0.25 && north - south <= 0.25;
        if (!finite || !small || Math.abs(west) > 180 || Math.abs(east) > 180 || Math.abs(south) > 90 || Math.abs(north) > 90) {
          res.status(400).json({ error: "bounds" });
          return;
        }
        upstreamUrl = wetlandOverlayUrl(west, south, east, north);
      } else {
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          res.status(400).json({ error: "lng and lat are required" });
          return;
        }
        upstreamUrl = publicEcologyUrl(kind as "nwi" | "nhd" | "nlcd", lng, lat);
      }
      let text = "";
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const upstream = await fetch(upstreamUrl, {
            headers: { Accept: "application/json", "User-Agent": "TPL/1.0" },
            signal: AbortSignal.timeout(8000),
          });
          text = await upstream.text();
          ok = upstream.ok && !text.includes("Proxy Error") && !text.includes("SSL Handshake");
        } catch (error) {
          text = "";
          if (attempt === 2) console.error("ecology lookup failed", error);
        }
        if (!ok && attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
      if (!ok) {
        res.setHeader("Cache-Control", "no-store");
        res.status(502).json({ error: "ecology lookup failed" });
        return;
      }
      res.status(200);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.type("application/json").send(text);
    } catch (error) {
      console.error("ecology lookup failed", error);
      res.setHeader("Cache-Control", "no-store");
      res.status(502).json({ error: "ecology lookup failed" });
    }
  });

  const reliefDir = path.join(os.tmpdir(), "tpl-relief-cache");
  app.get("/api/relief/:z/:x/:y.png", async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(String(req.params.y).replace(/\.png$/, ""));
    const n = 2 ** z;
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 9 || z > 14 || x < 0 || y < 0 || x >= n || y >= n) {
      res.status(400).json({ error: "tile" });
      return;
    }
    const file = path.join(reliefDir, `${z}-${x}-${y}-rock2.png`);
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 80) {
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.type("png").send(fs.readFileSync(file));
        return;
      }
      const west = (x / n) * 360 - 180;
      const east = ((x + 1) / n) * 360 - 180;
      const north = (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
      const south = (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n)));
      const pad = 8;
      const spanX = (east - west) * (pad / 256);
      const spanY = (north - south) * (pad / 256);
      const size = 256 + pad * 2;
      const upstream = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
        + `?bbox=${west - spanX},${south - spanY},${east + spanX},${north + spanY}&bboxSR=4326&imageSR=4326&size=${size},${size}&format=tiff&pixelType=F32&f=image`;
      let bytes: Buffer | null = null;
      for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
        try {
          const response = await fetch(upstream, { signal: AbortSignal.timeout(8000) });
          const type = response.headers.get("content-type") || "";
          if (!response.ok || !type.includes("tiff")) continue;
          const tiff = Buffer.from(await response.arrayBuffer());
          const grid = decodeElevationTiff(tiff);
          const lat = (north + south) / 2;
          const metersPerPx = ((east - west) * 111320 * Math.cos((lat * Math.PI) / 180)) / 256;
          const rgba = rockFaceRgba(grid.values, grid.width, grid.height, pad, 256, metersPerPx);
          bytes = encodeRgbaPng(256, 256, rgba);
        } catch (error) {
          if (attempt === 1) console.error("relief tile failed", error);
        }
      }
      if (!bytes) {
        res.setHeader("Cache-Control", "no-store");
        res.status(502).end();
        return;
      }
      fs.mkdirSync(reliefDir, { recursive: true });
      fs.writeFileSync(file, bytes);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.type("png").send(bytes);
    } catch (error) {
      console.error("relief tile failed", error);
      res.setHeader("Cache-Control", "no-store");
      res.status(502).end();
    }
  });

  app.get("/api/horizon", async (req, res) => {
    const lng = Number(req.query.lng);
    const lat = Number(req.query.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      res.status(400).json({ error: "lng and lat are required" });
      return;
    }
    try {
      const { fetchHorizon } = await import("./src/lib/terrain/horizon.ts");
      const pack = await fetchHorizon(lng, lat);
      res.setHeader("Cache-Control", "public, max-age=1800");
      res.json(pack);
    } catch (error) {
      console.error("horizon lookup failed", error);
      res.status(502).json({ error: "horizon lookup failed" });
    }
  });
  // Future test-fit handlers live on this router. The Admin SDK check runs first.
  app.use("/api/testfit", testFitRouter(firebaseConfig.firestoreDatabaseId));

  app.post("/api/subscribe", async (req, res) => {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }
    
    try {
      // Use email as document ID to avoid needing to read (which is restricted)
      const subscriberDoc = doc(db, "subscribers", email);
      await setDoc(subscriberDoc, subscriberFields(req.body));
      
      console.log(`New subscriber added to Firestore: ${email}`);
      res.status(200).json({ message: "Subscription successful" });
    } catch (error) {
      // If it fails due to permissions, it might be because the document already exists
      // and update is not allowed, which means they are already subscribed.
      console.error("Error adding subscriber to Firestore:", error);
      res.status(200).json({ message: "Subscription successful or already subscribed" });
    }
  });

  // Explicit route for sitemap.xml
  app.get("/sitemap.xml", (req, res) => {
    res.setHeader('Content-Type', 'application/xml');
    res.sendFile(path.join(process.cwd(), 'public', 'sitemap.xml'));
  });

  app.post("/api/news/refresh", async (req, res) => {
    refreshCompanyNews().catch(console.error);
    res.status(200).json({ message: "News refresh job started in background" });
  });

  app.post("/api/reports/request", async (req, res) => {
    const { persona, name, email, organization, instructions } = req.body;
    
    if (!persona || !name || !email || !organization || !instructions) {
      return res.status(400).json({ error: "All fields are required" });
    }
    
    try {
      const newRequestRef = doc(collection(db, "report_requests"));
      await setDoc(newRequestRef, {
        persona,
        name,
        email,
        organization,
        instructions,
        status: "new",
        date: new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
        notes: ""
      });
      
      console.log(`New report request stored: ${persona} from ${email}`);
      res.status(200).json({ message: "Request received successfully" });
    } catch (error) {
      console.error("Error storing report request:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  mountLiveFeeds(app);

  return app;
}

async function startServer() {
  const app = createApiApp();
  const PORT = Number(process.env.PORT) || 3000;

  // 72-hour CSV export task (runs at midnight every 3 days)
  cron.schedule("0 0 */3 * *", async () => {
    console.log("Generating 72-hour subscriber CSV export from Firestore...");
    console.log("Note: In this environment without a Service Account, the backend cannot bypass Firestore security rules to read all subscribers.");
    console.log("Please export subscribers directly from the Firebase Console.");
    
    /*
    try {
      const subscribersRef = collection(db, "subscribers");
      const querySnapshot = await getDocs(subscribersRef);
      const subscribersData = querySnapshot.docs.map(doc => doc.data());

      if (subscribersData.length === 0) {
        console.log("No subscribers to export.");
        return;
      }

      const parser = new Parser();
      const csv = parser.parse(subscribersData);
      
      // Email configuration
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST || "smtp.gmail.com",
        port: Number(process.env.SMTP_PORT) || 587,
        secure: false,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      const mailOptions = {
        from: '"The Physical Layer" <Research@aiphysicallayer.net>',
        to: "Research@aiphysicallayer.net",
        subject: "Subscriber Export - 72 Hour Report",
        text: "Please find the attached CSV file containing the latest subscribers.",
        attachments: [
          {
            filename: `subscribers_${new Date().toISOString().split('T')[0]}.csv`,
            content: csv,
          },
        ],
      };

      if (process.env.SMTP_USER && process.env.SMTP_PASS) {
        await transporter.sendMail(mailOptions);
        console.log("CSV export emailed successfully to Research@aiphysicallayer.net");
      } else {
        console.log("SMTP credentials missing. CSV generated but not emailed.");
        console.log("CSV Content Preview:\n", csv.substring(0, 200));
      }
    } catch (error) {
      console.error("Error during CSV export:", error);
    }
    */
  });

  // GRID3D — static PMTiles archive. Range requests so a CDN or R2 can host the same file later.
  app.get("/tiles/grid3d/grid3d.pmtiles", (req, res) => {
    const filePath = path.join(__dirname, "public/tiles/grid3d/grid3d.pmtiles");
    if (!fs.existsSync(filePath)) {
      res.status(404).type("text/plain").send("grid3d pmtiles not built");
      return;
    }
    const stat = fs.statSync(filePath);
    const size = stat.size;
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", "application/vnd.pmtiles");
    res.setHeader("Cache-Control", "public, max-age=3600");
    const header = req.headers.range;
    if (!header) {
      res.setHeader("Content-Length", size);
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
      return;
    }
    end = Math.min(end, size - 1);
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", end - start + 1);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    
    // Serve static files with proper caching
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          // Never cache HTML files to ensure users always get the latest asset links
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        } else if (filePath.replace(/\\/g, '/').includes('/assets/')) {
          // Cache hashed assets (CSS/JS) for 1 year. Windows paths use backslashes.
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    }));

    // Fallback for SPA routing
    app.get("*", (req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
}

if (!process.env.VERCEL && isDirectRun()) {
  cron.schedule("0 */8 * * 1-5", refreshCompanyNews);
  getDoc(doc(db, "test", "connection"))
    .then(() => console.log("Firestore connection test successful."))
    .catch((error) => console.error("Firestore connection test error:", error));
  startServer();
}
