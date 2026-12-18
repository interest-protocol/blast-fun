"use client";

import { useState } from "react";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { TradersMenu } from "./TradeLevelSettings.tsx";
import { DEFAULT_MIN_TRADE, KEY_LEVEL_HINTS, KEY_LEVEL_LABELS, type KeyLevelId, type MinTradeSize } from "./overlay-choices.ts";

function useExampleGroup(initial: boolean) {
  const [value, toggle] = useState<boolean | "paused">(initial);
  return { on: value === true, paused: value === "paused", pause: () => toggle("paused"), toggle };
}

function useLine(id: KeyLevelId) {
  const [on, toggle] = useState(true);
  return { id, label: KEY_LEVEL_LABELS[id], hint: KEY_LEVEL_HINTS[id], on, toggle };
}

/** The Overlays menu: trade size, who, reference lines, display, and Hide all / Reset. `lines` lists the lines a coin has data for. */
export function LevelsExample({ sparse = false, empty = false, lines: ids = ["ath", "graduation", "entry"] }: Readonly<{ sparse?: boolean; empty?: boolean; lines?: readonly KeyLevelId[] }>) {
  const phone = usePhoneLayout();
  const [size, setSize] = useState<MinTradeSize>(DEFAULT_MIN_TRADE);
  const [own, showOwn] = useState(true);
  const all = [useLine("ath"), useLine("graduation"), useLine("entry")];
  const [dev, showDev] = useState(true);
  const [wallets, showWallets] = useState(false);
  const large = useExampleGroup(!empty);
  const smart = useExampleGroup(!empty);
  const top = useExampleGroup(!sparse && !empty);
  const [average, setAverage] = useState(true);
  const [marks, setMarks] = useState(!empty);
  const levels = [{ side: "buy", count: 6, label: "$18.2K" }, { side: "sell", count: 4, label: "$24.9K" }] as const;
  const result = sparse ? { sample: 57, levels: levels.slice(0, 1) } : { sample: 100, levels };
  return <TradersMenu phone={phone} dev={{ on: dev, toggle: showDev }} wallets={{ on: wallets, toggle: showWallets }}
    size={{ value: size, set: setSize }} own={{ on: own, toggle: showOwn }} lines={all.filter(line => ids.includes(line.id))}
    hideAll={() => { showDev(false); showWallets(false); showOwn(false); for (const line of all) line.toggle(false); }}
    reset={() => { showDev(true); showWallets(!phone); showOwn(true); setAverage(true); setSize(DEFAULT_MIN_TRADE); for (const line of all) line.toggle(true); }}
    levels={{ averages: { on: average, toggle: setAverage }, ...large, pending: false, result, groups: {
      smart: { ...smart, wallets: 12, levels: result.levels },
      top: { ...top, wallets: 2, levels: sparse ? [] : [{ side: "buy", count: 4, label: "$13.8K" }] },
      marks: { on: marks, toggle: setMarks }, loading: false,
    } }} />;
}
