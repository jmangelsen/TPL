import dotenv from "dotenv";
import { startLivePoller } from "./poller.ts";
import { registerLiveRoutes } from "./routes.ts";

type App = { get: (path: string, handler: (req: unknown, res: { setHeader: (name: string, value: string) => void; json: (body: unknown) => void }) => void) => void };

let mounted = false;

/** Routes plus the on-disk poller. Safe to call once from server.ts. */
export function mountLiveFeeds(app: App): void {
  registerLiveRoutes(app);
  if (mounted) return;
  mounted = true;
  dotenv.config();
  dotenv.config({ path: ".env.local" });
  startLivePoller();
}
