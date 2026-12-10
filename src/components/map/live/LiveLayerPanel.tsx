import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { NO_DATA, USDM_CREDIT } from "../../../lib/liveCatalog";
import {
  announceLegendSheet,
  isPhonePanel,
  PhoneLauncher,
  PhoneSheet,
  useCloseForCardSheet,
  useCloseForOtherSheet,
  usePanelOpenOnDesktop,
} from "../phonePanel";
import "./live.css";

/** The legend sidebar renders this node while it is open on a desktop. */
function useLegendSlot(enabled: boolean) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!enabled) {
      setSlot(null);
      return;
    }
    const find = () => setSlot(document.getElementById("tpl-legend-live-slot"));
    find();
    const root = document.querySelector(".tpl-map-root") ?? document.body;
    const obs = new MutationObserver(find);
    obs.observe(root, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [enabled]);
  return slot;
}

export interface LiveLayerRow {
  id: string;
  label: string;
  color: string;
  on: boolean;
  fetchedAt: string | null;
  ok: boolean;
  skipped: boolean;
  stale: boolean;
  error: string | null;
  count: number;
  summary: string;
  cadence: string;
}

function when(row: LiveLayerRow): string {
  if (row.skipped) return "no data — EIA_API_KEY is not set";
  if (!row.fetchedAt) return NO_DATA;
  const stamp = row.fetchedAt.slice(0, 16).replace("T", " ") + " UTC";
  if (!row.ok && row.error) return `${stamp} · latest poll failed`;
  if (row.stale) return `${stamp} · stale`;
  return stamp;
}

export function LiveLayerPanel({
  rows,
  onToggle,
}: {
  rows: LiveLayerRow[];
  onToggle: (id: string) => void;
}) {
  const { phone, open, setOpen } = usePanelOpenOnDesktop();
  const slot = useLegendSlot(!phone);
  const close = () => setOpen(false);
  useCloseForCardSheet(phone && open, close);
  useCloseForOtherSheet(phone && open, close, "live");

  const openSheet = () => {
    setOpen(true);
    if (isPhonePanel()) announceLegendSheet("live");
  };

  const rowsList = (
    <div className="tpl-live-scroll">
      {rows.map((row) => (
        <button
          type="button"
          key={row.id}
          className={"tpl-live-row" + (row.on ? "" : " is-off")}
          aria-pressed={row.on}
          onClick={() => onToggle(row.id)}
        >
          <span className="tpl-live-dot" style={{ background: row.color }} />
          <span className="tpl-live-row-text">
            <span className="tpl-live-row-label">{row.label}</span>
            <span className="tpl-live-row-meta">{row.summary}</span>
            <span className="tpl-live-row-meta">Updated {when(row)}. {row.cadence}</span>
          </span>
          <span className="tpl-live-pill">{row.on ? "ON" : "OFF"}</span>
        </button>
      ))}
    </div>
  );

  const credit = (
    <div className="tpl-live-credit">
      <strong>US Drought Monitor. </strong>
      {USDM_CREDIT}
    </div>
  );

  const dock = (body: ReactNode) => (slot ? createPortal(body, slot) : null);

  if (!open) {
    if (phone) {
      return (
        <div className="tpl-live-launch">
          <PhoneLauncher onClick={openSheet} label="Live" />
        </div>
      );
    }
    if (slot) {
      return dock(
        <div className="tpl-live-dock">
          <button type="button" className="tpl-live-dock-h" onClick={() => setOpen(true)} aria-expanded={false}>
            <span>Live feeds</span>
            <ChevronRight size={12} />
          </button>
        </div>,
      );
    }
    return (
      <button type="button" className="tpl-live-fab" onClick={() => setOpen(true)}>
        Live feeds
      </button>
    );
  }

  if (phone) {
    return (
      <PhoneSheet onClose={close}>
        <div className="tpl-live-head">
          <div>
            <span className="tpl-live-title">Live feeds</span>
            <span className="tpl-live-sub">Each layer follows its source. Blank areas are no data, not zero.</span>
          </div>
        </div>
        {rowsList}
        {credit}
      </PhoneSheet>
    );
  }

  if (slot) {
    return dock(
      <div className="tpl-live-dock" aria-label="Live grid feeds">
        <button type="button" className="tpl-live-dock-h" onClick={close} aria-expanded>
          <span>Live feeds</span>
          <ChevronDown size={12} />
        </button>
        {rowsList}
        {credit}
      </div>,
    );
  }

  return (
    <aside className="tpl-live-panel" aria-label="Live grid feeds">
      <div className="tpl-live-head">
        <div>
          <span className="tpl-live-title">Live feeds</span>
          <span className="tpl-live-sub">Each layer follows its source. Blank areas are no data, not zero.</span>
        </div>
        <button type="button" className="tpl-live-close" onClick={close} aria-label="Collapse live feeds">×</button>
      </div>
      {rowsList}
      {credit}
    </aside>
  );
}
