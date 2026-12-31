import { useState } from "react";
import { saveChartPreference, useChartPreference } from "./chart-preferences.ts";

/**
 * Other people's trades stay off the candles until the viewer asks for them (Jose, 30 December). The Overlays menu
 * turns a group on and remembers that. `large-trades` stores the Whale switch.
 */
export function useTraderSwitch(key: "smart-money" | "large-trades") {
  const saved = useChartPreference(key);
  const [picked, set] = useState<"on" | "off">();
  const choice = picked ?? saved;
  function save(value: "on" | "off") {
    set(value);
    saveChartPreference(key, value);
  }
  return {
    on: choice === "on",
    toggle: (value: boolean) => save(value ? "on" : "off"),
  };
}
