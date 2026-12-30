import type { KitExample } from "../../../kit/catalog/example.ts";
import { SidePanels, type SideCoin, type SideTrade } from "./SidePanels.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

const COINS: readonly SideCoin[] = [
  { key: "a", symbol: "AUG", toneKey: "0xaug::august::AUGUST", href: "#aug", value: "$212.40", gain: { amount: "14.10", dir: "up" } },
  { key: "s", symbol: "STONE", toneKey: "0xstone::stone::STONE", href: "#stone", value: "$164.80", gain: { amount: "61.90", dir: "up" } },
  { key: "v", symbol: "VELA", toneKey: "0xvela::vela::VELA", href: "#vela", value: "$117.00", gain: { amount: "9.40", dir: "down" } },
  { key: "f", symbol: "AVERYLONGTICKERNAME", toneKey: "0xfog::fog::FOG", href: "#fog", value: "$1,117,204.00", gain: null },
];

const who = (name: string) => ({ name, toneKey: name, href: `#${name}` });
const TRADES: readonly SideTrade[] = [
  { id: "1", side: "buy", who: who("mooncat"), amount: "$42", cap: "$27.6K", age: "now", coin: COINS[0]!, label: "mooncat bought $42 of AUG at $27.6K market cap, now" },
  { id: "2", side: "sell", who: who("0x1a2b\u20269f0e"), amount: "$1.18K", cap: "$295K", age: "18m", coin: COINS[1]!, label: "0x1a2b\u20269f0e sold $1.18K of STONE at $295K market cap, 18m ago" },
  { id: "3", side: "join", who: who("a_very_long_callsign"), amount: "$64", cap: null, age: "23m", coin: COINS[2]!, label: "a_very_long_callsign joined with $64 of VELA, 23m ago" },
  { id: "4", side: "buy", who: null, amount: "$8", cap: null, age: "3d", coin: COINS[2]!, label: "Someone bought $8 of VELA, 3d ago" },
  { id: "5", side: "sell", who: who("deepblue"), amount: null, cap: "$4.6M", age: "4d", coin: COINS[3]!, label: "deepblue sold of AVERYLONGTICKERNAME at $4.6M market cap, 4d ago" },
];

const trades = { rows: TRADES, following: false, onFollowing: noop, onHold: noop };

const examples: KitExample[] = [
  {
    id: "side-panels",
    title: "Your coins above Live",
    frame: "desktop",
    height: 760,
    render: () => <div className={styles.side}><SidePanels coins={{ rows: COINS, total: "$494.20", more: 3, onMore: noop }} onHide={noop} trades={trades} /></div>,
  },
  {
    id: "side-panels-visitor",
    title: "Signed out: Live takes the whole side",
    frame: "desktop",
    height: 760,
    render: () => <div className={styles.side}><SidePanels onHide={noop} trades={trades} /></div>,
  },
  {
    id: "side-panels-loading",
    title: "Loading",
    frame: "desktop",
    height: 760,
    render: () => <div className={styles.side}><SidePanels coins={{ rows: null, total: null, more: 0, onMore: noop }} onHide={noop} trades={{ ...trades, rows: null }} /></div>,
  },
  {
    id: "side-panels-empty",
    title: "No coins yet, and nobody you follow traded",
    frame: "desktop",
    height: 760,
    render: () => <div className={styles.side}><SidePanels coins={{ rows: [], total: null, more: 0, onMore: noop }} onHide={noop} trades={{ ...trades, rows: [], following: true }} /></div>,
  },
];

export default examples;
