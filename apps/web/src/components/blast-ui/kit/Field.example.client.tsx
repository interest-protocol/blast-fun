"use client";

import { useState } from "react";

import styles from "./Field.example.module.css";
import { AmountField, FieldInput, Presets } from "./Field.tsx";

const shares = [
  { value: "25", label: "25%" },
  { value: "50", label: "50%" },
  { value: "75", label: "75%" },
  { value: "100", label: "100%" },
] as const;

type Share = (typeof shares)[number]["value"];

export function TradePresetsExample() {
  const [share, setShare] = useState<Share | undefined>("50");
  return <Presets surface="toolbar" aria-label="Amount presets" options={shares} value={share} onPick={setShare} />;
}

export function SendExample() {
  const [share, setShare] = useState<Share | undefined>("50");
  return (
    <div className={styles.send}>
      <AmountField
        id="field-send-amount"
        label="Send"
        onChange={() => setShare(undefined)}
        sub={<span>$1,240.50</span>}
        top={<span className={styles.balance}>412.6 SUI</span>}
        trailing={<span className={styles.coin}>SUI</span>}
      />
      <Presets
        aria-label="Amount presets"
        onPick={setShare}
        options={shares}
        surface="toolbar"
        value={share}
      />
      <FieldInput
        aria-label="To address or name.sui"
        placeholder="To: 0x… or name.sui"
        spellCheck={false}
      />
    </div>
  );
}
