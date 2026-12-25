import type { KitExample } from "../../../kit/catalog/example.ts";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import type { SaleRaise } from "../sale-raise.ts";
import { PresaleDetails, type SaleBackerLine, type SaleFacts } from "./PresaleDetails.tsx";
import styles from "./DesktopCoinRow.module.css";

const LONG_NAME = "Gigachad Super Cycle Twenty Twenty Six Edition";

function backer(name: string, amount: string, when: string, followed = false): SaleBackerLine {
  return { key: name + when, name, avatar: null, followed, amount, when };
}

/** Filling well: the team is small and locked, and someone the viewer follows is in. */
const FILLING: SaleFacts = {
  line: [0, 2, 3, 8, 9, 14, 22, 30, 41, 60, 78, 97],
  openToAll: false,
  price: { text: "+25.9%" }, pool: { text: "$490K" }, team: { text: "4.0% · vests 6 mo" }, top10: { text: "10.1%" }, yours: null,
  backers: [backer("Luca Romano", "$15K", "23m", true), backer("Mira Chen", "$2K", "6m"), backer("0x1a2b…9f0e", "$12.4K", "38m")],
  level: "Low", reason: null,
};
const EMPTY: SaleFacts = {
  ...FILLING, line: null, price: { text: "+63.3%" }, pool: { text: "$1.96M" }, team: { text: "19.0% · lock unknown", warning: "High" }, top10: null, yours: "Your lock unknown",
  backers: [], level: "High", reason: "team 19.0%",
};
const WORST: SaleFacts = {
  ...FILLING, yours: "You vest 12 mo", price: { text: "−80.0%", warning: "Medium" }, team: { text: "20.1% · part unlocked", warning: "High" },
  backers: [0, 1, 2].map((n) => backer(LONG_NAME, "1.28M SUI", `${n + 21}d`, n === 0)), level: "High", reason: "top backer 10.04%",
};
const UNREAD: SaleFacts = { line: null, openToAll: false, price: null, pool: null, team: null, top10: null, yours: null, backers: [], level: "Unrated", reason: null };

const RAISE: SaleRaise = { raised: "$243K", target: "$250K", backers: 1_012, clock: "2h left", allowlisted: false };

function Preview({ presale = RAISE, progress = 97.2, facts }: Readonly<{ presale?: SaleRaise; progress?: number; facts?: SaleFacts | null }>) {
  return <HoverTip say="MOON" open detail={<div className={styles.sale}><PresaleDetails presale={presale} progress={progress} facts={facts} /></div>}>
    <KitButton>MOON</KitButton>
  </HoverTip>;
}

const examples: KitExample[] = [
  { id: "presale-details", title: "Presale preview: nearly full, low risk, a followed backer first", frame: "desktop", height: 560, render: () => <Preview facts={FILLING} /> },
  {
    id: "presale-details-empty", title: "Presale preview: no backers yet, the team's share sets High", frame: "desktop", height: 420,
    render: () => <Preview presale={{ ...RAISE, raised: "$0", target: "$1M", backers: 0, clock: "1d left" }} progress={0} facts={EMPTY} />,
  },
  {
    id: "presale-details-worst", title: "Presale preview: worst case, longest names and figures, the coins locked", frame: "desktop", height: 560,
    render: () => <Preview presale={{ raised: "12.85M\u00a0SUI", target: "12.8M\u00a0SUI", backers: 128_412, clock: "11d left", allowlisted: true }} progress={100} facts={WORST} />,
  },
  { id: "presale-details-loading", title: "Presale preview: the sale is still read", frame: "desktop", height: 560, render: () => <Preview facts={null} /> },
  { id: "presale-details-unread", title: "Presale preview: the read failed", frame: "desktop", height: 560, render: () => <Preview facts={UNREAD} /> },
];

export default examples;
