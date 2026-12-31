import type { KitExample } from "../../../kit/catalog/example.ts";
import { SidePanelExample } from "./SidePanel.example.client.tsx";
import type { TradeLineModel } from "../TradeLine.tsx";

const COINS: readonly TradeLineModel["coin"][] = [
  { symbol: "AUG", toneKey: "0xaug::august::AUGUST", href: "#aug" },
  { symbol: "STONE", toneKey: "0xstone::stone::STONE", href: "#stone" },
  { symbol: "VELA", toneKey: "0xvela::vela::VELA", href: "#vela" },
  { symbol: "AVERYLONGTICKERNAME", toneKey: "0xfog::fog::FOG", href: "#fog" },
];

const who = (name: string) => ({ name, toneKey: name, href: `#${name}` });
const TRADES: readonly TradeLineModel[] = [
  { id: "1", side: "buy", who: who("mooncat"), amount: "$42", cap: "$27.6K", age: "now", coin: COINS[0]!, label: "mooncat bought $42 of AUG at $27.6K market cap, now" },
  { id: "2", side: "sell", who: who("0x1a2b\u20269f0e"), amount: "$1.18K", cap: "$295K", age: "18m", coin: COINS[1]!, label: "0x1a2b\u20269f0e sold $1.18K of STONE at $295K market cap, 18m ago" },
  { id: "3", side: "join", who: who("a_very_long_callsign"), amount: "$64", cap: null, age: "23m", coin: COINS[2]!, label: "a_very_long_callsign joined with $64 of VELA, 23m ago" },
  { id: "4", side: "buy", who: null, amount: "$8", cap: null, age: "3d", coin: COINS[2]!, label: "Someone bought $8 of VELA, 3d ago" },
  { id: "5", side: "sell", who: who("deepblue"), amount: null, cap: "$4.6M", age: "4d", coin: COINS[3]!, label: "deepblue sold of AVERYLONGTICKERNAME at $4.6M market cap, 4d ago" },
];

const TRADERS = [
  { key: "mooncat", name: "mooncat", href: "#mooncat", profit: "$1.24K" },
  { key: "deepblue", name: "deepblue", href: "#deepblue", profit: "$812" },
  { key: "long", name: "Aleksandra Konstantinopoulou-Whitfield", href: "#long", profit: "$42.10" },
];

const examples: KitExample[] = [
  {
    id: "side-panel",
    title: "Live: everyone's trades as they land",
    frame: "desktop",
    height: 760,
    render: () => <SidePanelExample trades={TRADES} />,
  },
  {
    id: "side-panel-loading",
    title: "Loading",
    frame: "desktop",
    height: 760,
    render: () => <SidePanelExample trades={null} />,
  },
  {
    id: "side-panel-empty",
    title: "Nobody you follow traded",
    frame: "desktop",
    height: 760,
    render: () => <SidePanelExample following trades={[]} />,
  },
  {
    id: "side-panel-traders",
    title: "The Theses tab: the week's best traders",
    frame: "desktop",
    height: 760,
    render: () => <SidePanelExample traders={TRADERS} />,
  },
];

export default examples;
