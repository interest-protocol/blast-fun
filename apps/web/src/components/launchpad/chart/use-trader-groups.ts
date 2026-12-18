import { useState } from "react";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { saveChartPreference, useChartPreference } from "./chart-preferences.ts";

// A paused group comes back with the next display, even after a reload.
/**
 * A layer the viewer never chose starts on at desktop widths and off on a phone, where the
 * candles are the hero (Jose, 2026-12-17); the Traders menu turns it on and remembers that.
 * `large-trades` stores the Whale switch, which starts off.
 */
export function useTraderSwitch(key: "smart-money" | "large-trades" | "trader-marks", restore = false) {
  const saved = useChartPreference(key);
  const phone = usePhoneLayout();
  const [picked, set] = useState<"on" | "off" | "paused">();
  const choice = picked ?? (restore ? "on" : saved);
  function save(value: "on" | "off" | "paused") {
    set(value);
    saveChartPreference(key, value);
  }
  return {
    on: choice === "on" || (!choice && !phone && key !== "large-trades"),
    paused: choice === "paused",
    pause: () => save("paused"),
    toggle: (value: boolean) => save(value ? "on" : "off"),
  };
}
