import type { KitExample } from "../../kit/catalog/example.ts";
import { TraderSignals } from "./TraderSignals.tsx";
import styles from "./TraderSignals.example.module.css";

const WALLET = `0x${"7b".repeat(32)}`;
const examples: KitExample[] = [{
  id: "coin-signals-inspect", title: "Inspect overlapping groups and opposite trades", frame: "both",
  render: () => <div className={styles.plot}><TraderSignals marks={[
    { x: 72, y: 80, bucket: 180000, side: "buy",
      fills: [{ group: "Smart Money", side: "buy", timestampMs: 180010 }, { group: "Whale", side: "sell", timestampMs: 180200 }] },
    { x: 72, y: 24, bucket: 180000, side: "sell", fills: [{ group: "Whale", side: "sell", timestampMs: 180001 }] },
    { x: 148, y: 80, bucket: 240000, side: "buy", fills: [{ group: "Whale", side: "buy", timestampMs: 240200, trader: WALLET }] },
  ]} /></div>,
}];
export default examples;
