"use client";

import { useState } from "react";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { TradersMenu } from "./TradeLevelSettings.tsx";

function useExampleGroup(initial: boolean) {
  const [value, toggle] = useState<boolean | "paused">(initial);
  return { on: value === true, paused: value === "paused", pause: () => toggle("paused"), toggle };
}

export function LevelsExample({ sparse = false, empty = false }: Readonly<{ sparse?: boolean; empty?: boolean }>) {
  const phone = usePhoneLayout();
  const [dev, showDev] = useState(true);
  const [wallets, showWallets] = useState(false);
  const large = useExampleGroup(!empty);
  const smart = useExampleGroup(!empty);
  const top = useExampleGroup(!sparse && !empty);
  const [average, setAverage] = useState(false);
  const [marks, setMarks] = useState(!empty);
  const levels = [{ side: "buy", count: 6, label: "$18.2K" }, { side: "sell", count: 4, label: "$24.9K" }] as const;
  const result = sparse ? { sample: 57, levels: levels.slice(0, 1) } : { sample: 100, levels };
  return <TradersMenu phone={phone} dev={{ on: dev, toggle: showDev }} wallets={{ on: wallets, toggle: showWallets }}
    levels={{ averages: { on: average, toggle: setAverage }, ...large, pending: false, result, groups: {
      smart: { ...smart, wallets: 12, levels: result.levels },
      top: { ...top, wallets: 2, levels: sparse ? [] : [{ side: "buy", count: 4, label: "$13.8K" }] },
      marks: { on: marks, toggle: setMarks }, loading: false,
    } }} />;
}
