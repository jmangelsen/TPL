import { LIVE_SOURCES, type LiveSourceId } from "../../src/lib/liveCatalog.ts";
import { rememberFailure } from "./cache.ts";
import { fetchOdin, fetchPge, fetchXcel, publishOutages } from "./fetchers/outages.ts";
import { fetchNifc, fetchNws, fetchPsps, fetchUsdm } from "./fetchers/weather.ts";
import { fetchBaAreas, fetchCaiso, fetchEia, fetchErcot, publishStress } from "./fetchers/grid.ts";

interface Job {
  id: LiveSourceId;
  run: () => Promise<void>;
  after?: () => void;
}

const JOBS: Job[] = [
  { id: "odin", run: fetchOdin, after: publishOutages },
  { id: "xcel", run: fetchXcel, after: publishOutages },
  { id: "pge", run: fetchPge, after: publishOutages },
  { id: "nws", run: fetchNws, after: publishStress },
  { id: "nifc", run: fetchNifc },
  { id: "psps", run: fetchPsps },
  { id: "usdm", run: fetchUsdm },
  { id: "eia930", run: fetchEia, after: publishStress },
  { id: "ercot", run: fetchErcot, after: publishStress },
  { id: "caiso", run: fetchCaiso, after: publishStress },
  { id: "ba_areas", run: fetchBaAreas, after: publishStress },
];

const busy = new Set<string>();
let started = false;

function redact(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/api_key=[^&\s]+/gi, "api_key=REDACTED");
}

async function runJob(job: Job): Promise<void> {
  if (busy.has(job.id)) return;
  busy.add(job.id);
  try {
    await job.run();
  } catch (error) {
    rememberFailure(job.id, redact(error));
  } finally {
    busy.delete(job.id);
    try {
      job.after?.();
    } catch (error) {
      console.warn(`[live] ${job.id} publish failed: ${redact(error)}`);
    }
  }
}

export function startLivePoller(): void {
  if (started) return;
  started = true;
  console.log("[live] poller started");
  for (const job of JOBS) {
    const seconds = LIVE_SOURCES[job.id].refreshSeconds;
    void runJob(job);
    setInterval(() => void runJob(job), seconds * 1000);
  }
}
