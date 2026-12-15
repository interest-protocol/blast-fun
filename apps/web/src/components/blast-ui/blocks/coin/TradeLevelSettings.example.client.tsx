"use client";

import { useState } from "react";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { TradersMenu } from "./TradeLevelSettings.tsx";

export function LevelsExample({ sparse = false, empty = false }: Readonly<{ sparse?: boolean; empty?: boolean }>) {
  const phone = usePhoneLayout();
  const [dev, showDev] = useState(true);
  const [wallets, showWallets] = useState(false);
  const [on, toggle] = useState(!empty);
  const [smart, showSmart] = useState(!empty);
  const [top, showTop] = useState(!sparse && !empty);
  const [average, setAverage] = useState(false);
  const [marks, setMarks] = useState(!empty);
  const levels = [{ side: "buy", count: 6, label: "$18.2K" }, { side: "sell", count: 4, label: "$24.9K" }] as const;
  const result = sparse ? { sample: 57, levels: levels.slice(0, 1) } : { sample: 100, levels };
  return <TradersMenu phone={phone} dev={{ on: dev, toggle: showDev }} wallets={{ on: wallets, toggle: showWallets }}
    levels={{ averages: { on: average, toggle: setAverage }, on, toggle, pending: false, result, groups: {
      smart: { on: smart, toggle: showSmart, wallets: 12, levels: result.levels },
      top: { on: top, toggle: showTop, wallets: 2, levels: sparse ? [] : [{ side: "buy", count: 4, label: "$13.8K" }] },
      marks: { on: marks, toggle: setMarks }, loading: false,
    } }} />;
}
