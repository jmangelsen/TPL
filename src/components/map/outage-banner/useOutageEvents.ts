import { useEffect, useState } from 'react';
import { fetchLiveSnapshot, loadDevFixture } from '../../../lib/outageBanner/liveClient';
import { eventTouchesHighVoltage } from '../../../lib/outageBanner/intersectLines';
import { mergeRanked, rankSnapshot } from '../../../lib/outageBanner/rankEvents';
import { OUTAGE_BANNER_THRESHOLDS } from '../../../lib/outageBanner/thresholds';
import type { BannerEvent } from '../../../lib/outageBanner/types';

const FIXTURE_KEY = 'tpl.outageBanner.fixture';
const DISMISS_KEY = 'tpl.outageBanner.dismissed';

function readDismissed(): string[] {
  try {
    const raw = sessionStorage.getItem(DISMISS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function useOutageEvents() {
  const dev = import.meta.env.DEV === true;
  const [fixtureOn, setFixtureOnState] = useState(() => dev && sessionStorage.getItem(FIXTURE_KEY) === '1');
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  const [events, setEvents] = useState<BannerEvent[]>([]);

  const setFixtureOn = (on: boolean) => {
    if (!dev) return;
    setFixtureOnState(on);
    try { sessionStorage.setItem(FIXTURE_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  };

  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;

    const publish = async (snapshot: Awaited<ReturnType<typeof fetchLiveSnapshot>>) => {
      const ranked = rankSnapshot(snapshot);
      if (controller.signal.aborted) return;
      setEvents(ranked.ready);
      const confirmed: BannerEvent[] = [];
      for (const event of ranked.pendingNws) {
        if (controller.signal.aborted) return;
        try {
          if (await eventTouchesHighVoltage(event, controller.signal)) {
            confirmed.push({ ...event, pendingHighVoltage: false });
          }
        } catch {
          /* a failed tile read drops the alert rather than inventing a hit */
        }
      }
      if (controller.signal.aborted) return;
      setEvents(mergeRanked(ranked.ready, confirmed));
    };

    if (fixtureOn && dev) {
      loadDevFixture().then((snapshot) => { if (!controller.signal.aborted) publish(snapshot); });
      return () => controller.abort();
    }

    const tick = () => {
      fetchLiveSnapshot(controller.signal).then((snapshot) => {
        if (!controller.signal.aborted) publish(snapshot);
      });
    };
    tick();
    timer = window.setInterval(tick, OUTAGE_BANNER_THRESHOLDS.pollMs);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [fixtureOn, dev]);

  const visible = events.filter((event) => !dismissed.includes(event.id));

  const dismiss = () => {
    const ids = Array.from(new Set([...dismissed, ...visible.map((event) => event.id)]));
    setDismissed(ids);
    try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify(ids)); } catch { /* private mode */ }
  };

  return { events, visible, dismiss, fixtureOn, setFixtureOn, dev };
}
