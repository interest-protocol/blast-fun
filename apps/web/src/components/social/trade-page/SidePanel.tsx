"use client";

import clsx from "clsx";
import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";

import { WALLET_TAB_LABEL } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { BackButton } from "#web/components/blast-ui/PageBack.tsx";

import { closeWallet, useWallet, WalletHost } from "../app-home/wallet";
import styles from "./side-panel.module.css";

type PanelPageProps = Readonly<{
  title: string;
  /** A press on the main button is not over: its form stays. */
  held?: boolean;
  /** Its button is docked, and holds the foot of the card. */
  docked?: boolean;
  onBack: () => void;
  children: ReactNode;
}>;

/** A form in the card beside the chart, in the place of the item it is about: the chart and the table stay in view. */
export function PanelPage({ title, held = false, docked = false, onBack, children }: PanelPageProps) {
  const section = useRef<HTMLElement>(null);
  const start = useEffectEvent(() => {
    // The press that opened this left with its button. A form that takes the keyboard itself has done so by now.
    if (!section.current?.contains(document.activeElement)) section.current?.focus({ preventScroll: true });
  });
  useEffect(() => start(), []);
  return <section aria-label={title} className={clsx("k-card m", fade.surface, fade.solid, styles.panel)} data-side-page="" ref={section} tabIndex={-1}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || event.defaultPrevented || held) return;
      event.preventDefault();
      onBack();
    }}>
    <header className={styles.head}><BackButton aria-label="Back" disabled={held} onClick={onBack} /><h2>{title}</h2></header>
    <div className={clsx(styles.body, docked && styles.docked)}>{children}</div>
  </section>;
}

/** The card beside the chart. When its form is gone the keyboard goes back to the item, or to the form that was under it, not to the top of the page. */
export function SideCard({ form, children }: Readonly<{ /** The form that stands in it. */ form: string | null; children: ReactNode }>) {
  const place = useRef<HTMLDivElement>(null);
  const had = useRef(false);
  useEffect(() => {
    const changed = form !== null || had.current;
    had.current = form !== null;
    if (!changed) return;
    if (document.activeElement === document.body) place.current?.querySelector<HTMLElement>("section")?.focus({ preventScroll: true });
  }, [form]);
  // A form ends above the window's bottom bar, so it has to know where in the window the card starts. As the page scrolls it gets longer, down to the table's foot.
  useEffect(() => {
    const card = place.current;
    const page = card?.closest<HTMLElement>("[data-trade-page]");
    if (!card || !page) return;
    const read = () => card.style.setProperty("--card-top", `${Math.ceil(card.getBoundingClientRect().top)}px`);
    const seen = new ResizeObserver(read);
    seen.observe(page);
    window.addEventListener("scroll", read, { passive: true });
    return () => { seen.disconnect(); window.removeEventListener("scroll", read); };
  }, []);
  return <div className={styles.side} ref={place}>{children}</div>;
}

/** Whether the wallet's Deposit, Withdraw or Bridge stands in the card. */
export function useSideWallet() {
  const { place, view } = useWallet();
  useEffect(() => () => closeWallet("page"), []);
  return place === "page" && view !== null && view !== "wallet" && view !== "sell-all" ? view : null;
}

export function SideWallet({ tab }: Readonly<{ tab: NonNullable<ReturnType<typeof useSideWallet>> }>) {
  return <PanelPage key={tab} onBack={() => closeWallet("page")} title={WALLET_TAB_LABEL[tab]}><WalletHost frame="desktop" place="page" /></PanelPage>;
}
