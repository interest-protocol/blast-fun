import type { KitExample } from "../../kit/catalog/example.ts";
import type { SignalFill } from "./TraderSignals.tsx";
import { TraderSignalsExample } from "./TraderSignals.example.client.tsx";
import styles from "./TraderSignals.example.module.css";

const WALLET = `0x${"7b".repeat(32)}`;
const SUI = { symbol: "SUI", coinType: "0x2::sui::SUI" };
const sold: SignalFill = { group: "Smart Money", side: "sell", timestampMs: 180200, trader: WALLET, detail: { usd: 78.93, quote: { amount: "302,464", ...SUI }, cap: "$20.1K" } };
const bought: SignalFill = { group: "Whale", side: "buy", timestampMs: 240200, trader: WALLET, detail: { usd: 1_234_567.89, quote: { amount: "13.02M", symbol: "LONGCOINNAME" }, cap: "$120.4M" } };

const several = (group: "Whale" | "Smart Money", side: "buy" | "sell", trades: number) =>
  Array.from({ length: trades }, (_, index) => ({ group, side, timestampMs: 300000 + index, trader: WALLET }));
const examples: KitExample[] = [{
  id: "coin-signals-inspect", title: "Inspect overlapping groups and opposite trades", frame: "both",
  render: () => <div className={styles.plot}><TraderSignalsExample marks={[
    { x: 72, y: 80, bucket: 180000, side: "buy",
      fills: [{ group: "Smart Money", side: "buy", timestampMs: 180010 }, { group: "Whale", side: "sell", timestampMs: 180200 }] },
    { x: 72, y: 24, bucket: 180000, side: "sell", fills: [sold] },
    { x: 148, y: 80, bucket: 240000, side: "buy", fills: [bought] },
    { x: 148, y: 24, bucket: 240000, side: "sell", fills: [sold, { ...sold, timestampMs: 180300 }, { ...sold, side: "buy", timestampMs: 180400 }] },
    { x: 200, y: 80, bucket: 300000, side: "buy", fills: several("Whale", "buy", 4) },
    { x: 228, y: 80, bucket: 360000, side: "sell", fills: several("Smart Money", "sell", 12) },
    { x: 280, y: 80, bucket: 420000, side: "buy", fills: [...several("Whale", "buy", 2), ...several("Whale", "sell", 1)] },
  ]} /></div>,
}];
export default examples;
