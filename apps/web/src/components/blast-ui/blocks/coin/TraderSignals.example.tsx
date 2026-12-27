import type { KitExample } from "../../kit/catalog/example.ts";
import { TraderSignals, type SignalFill } from "./TraderSignals.tsx";
import styles from "./TraderSignals.example.module.css";

const WALLET = `0x${"7b".repeat(32)}`;
const SUI = { symbol: "SUI", coinType: "0x2::sui::SUI" };
const sold: SignalFill = { group: "Smart Money", side: "sell", timestampMs: 180200, trader: WALLET, detail: { usd: 78.93, quote: { amount: "302,464", ...SUI }, cap: "$20.1K" } };
const bought: SignalFill = { group: "Whale", side: "buy", timestampMs: 240200, trader: WALLET, detail: { usd: 1_234_567.89, quote: { amount: "13.02M", symbol: "LONGCOINNAME" }, cap: "$120.4M" } };

const examples: KitExample[] = [{
  id: "coin-signals-inspect", title: "Inspect overlapping groups and opposite trades", frame: "both",
  render: () => <div className={styles.plot}><TraderSignals marks={[
    { x: 72, y: 80, bucket: 180000, side: "buy",
      fills: [{ group: "Smart Money", side: "buy", timestampMs: 180010 }, { group: "Whale", side: "sell", timestampMs: 180200 }] },
    { x: 72, y: 24, bucket: 180000, side: "sell", fills: [sold] },
    { x: 148, y: 80, bucket: 240000, side: "buy", fills: [bought] },
    { x: 148, y: 24, bucket: 240000, side: "sell", fills: [sold, { ...sold, timestampMs: 180300 }, { ...sold, side: "buy", timestampMs: 180400 }] },
  ]} /></div>,
}];
export default examples;
