import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Layers } from 'lucide-react';
import './phoneSheets.css';

/** Phones and large phones. iPhone widths sit under 768. */
export const PHONE_PANEL_MQ = '(max-width: 767px)';

export function isPhonePanel() {
  return typeof window !== 'undefined' && window.matchMedia(PHONE_PANEL_MQ).matches;
}

export function usePhonePanel() {
  const [phone, setPhone] = useState(isPhonePanel);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_PANEL_MQ);
    const onChange = () => setPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return phone;
}

/** Start closed on a phone. Crossing into phone width closes an open panel. */
export function usePanelOpenOnDesktop() {
  const phone = usePhonePanel();
  const [open, setOpen] = useState(() => !isPhonePanel());
  useEffect(() => {
    if (phone) setOpen(false);
  }, [phone]);
  return { phone, open, setOpen };
}

export function announceLegendSheet() {
  window.dispatchEvent(new CustomEvent('tpl-legend-sheet-open'));
}

/** Close this panel when a pinned info card takes the bottom sheet. */
export function useCloseForCardSheet(active: boolean, close: () => void) {
  useEffect(() => {
    if (!active) return;
    const onCard = () => close();
    window.addEventListener('tpl-card-sheet-open', onCard);
    return () => window.removeEventListener('tpl-card-sheet-open', onCard);
  }, [active, close]);
}

export function PhoneLauncher({ onClick, label = 'Layers' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="tpl-phone-launcher" onClick={onClick}>
      <Layers size={15} />
      {label}
    </button>
  );
}

export function PhoneSheetBar({ onClose }: { onClose: () => void }) {
  const startY = useRef<number | null>(null);
  return (
    <div
      className="tpl-phone-sheet-bar"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        startY.current = e.clientY;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (startY.current != null && e.clientY - startY.current > 48) onClose();
        startY.current = null;
      }}
    >
      <span className="tpl-phone-sheet-grip" aria-hidden />
      <button type="button" className="tpl-phone-sheet-close" aria-label="Close layers" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

export function PhoneSheetBackdrop({ onClose }: { onClose: () => void }) {
  return <button type="button" className="tpl-phone-sheet-backdrop" aria-label="Close layers" onClick={onClose} />;
}

export function PhoneSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <>
      <PhoneSheetBackdrop onClose={onClose} />
      <div className="tpl-phone-sheet" onWheel={(e) => e.stopPropagation()}>
        <PhoneSheetBar onClose={onClose} />
        <div className="tpl-phone-sheet-body">{children}</div>
      </div>
    </>
  );
}
