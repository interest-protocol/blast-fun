import { useEffect, useRef } from "react";

import { reloadPage } from "#web/lib/lost-code.ts";
import { EmptyState } from "./EmptyState.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import styles from "./LateParts.module.css";
import { showToast } from "./show-toast.tsx";

const sayInToast = (name: string) =>
  showToast(`${name} did not load`, { tone: "error", action: { label: "Reload page", onClick: reloadPage }, id: `late-${name}` });

/** Stands where a part of the page would: it did not load, and a reload is what brings it. */
export function PartFailed({ name, className }: Readonly<{ name: string; className?: string }>) {
  return <EmptyState className={className} compact role="alert" title={`${name} did not load`} action={<KitButton size="sm" onClick={reloadPage}>Reload</KitButton>} />;
}

const TRADE_FORM = "The trade form";

/**
 * The trade form's own failure. A phone keeps the form in a closed sheet, where a trader back from their wallet app
 * would not see it, so there it is said in a toast as well.
 */
export function TradeFormFailed() {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!place.current?.isConnected) sayInToast(TRADE_FORM);
  }, []);
  return <div className={styles.trade} ref={place}><PartFailed name={TRADE_FORM} /></div>;
}

export type Closing = Readonly<{ close?: () => void; onClose?: () => void; onClosed?: () => void }>;

/** A window that did not load has no place of its own: it says so in a toast, and closes what waited for it. */
export function WindowFailed({ name, close, onClose, onClosed }: Closing & Readonly<{ name: string }>) {
  const shut = close ?? onClose ?? onClosed;
  useEffect(() => {
    sayInToast(name);
    shut?.();
  }, [name, shut]);
  return null;
}
