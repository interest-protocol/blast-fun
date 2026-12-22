import { PhoneMoonRow, DesktopRadRow } from "./example-rows.tsx";
import type { KitExample } from "./catalog/example.ts";
import { QuickBuy, QuickBuyDock } from "./QuickBuy.tsx";
import styles from "./Tag.example.module.css";

/** From a preset too small to write to the most a trader can save. */
const AMOUNTS = ([["0.01", "USDC"], ["1", "SUI"], ["25", "USDC"], ["99999.99", "SUI"], ["999999999.999999", "USDC"]] as const)
  .map(([amount, coin]) => ({ amount, coin, label: `Quick buy ${amount} ${coin} of Nogas` }));

const examples: KitExample[] = [
  {
    // Paper Moon's 10 SUI button, pinned to the row's right edge.
    id: "qbuy-row-phone",
    title: "Phone rich row",
    frame: "phone",
    height: 80,
    render: () => <PhoneMoonRow />,
  },
  {
    // Radial's 2 SUI button, shown on the row's hover.
    id: "qbuy-row-desktop",
    title: "Desktop rich row (shown on hover)",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow />,
  },
  {
    id: "qbuy-busy",
    title: "Busy: spinner in place of the amount",
    frame: "both",
    height: 80,
    render: () => <PhoneMoonRow busy />,
  },
  {
    id: "qbuy-disabled",
    title: "Desktop, disabled",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow disabled />,
  },
  {
    id: "qbuy-alone",
    title: "Buy (Posts), USDC, no coin, in a table dock",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <QuickBuy form="phone" label="Buy Paper Moon" />
        <QuickBuy form="desktop" label="Buy Paper Moon" />
        <QuickBuy amount="25" coin="USDC" form="desktop" label="Quick buy 25 USDC of Paper Moon" />
        <QuickBuy amount="0.5" coin="SUI" form="desktop" label="Quick buy 0.5 SUI of Paper Moon" />
        <QuickBuy amount="0.5" coin="SUI" routed form="desktop" label="Quick buy 0.5 SUI of Paper Moon, paid with another coin" />
        <QuickBuy amount="10" coin="SUI" form="phone" label="Buy 10 SUI · Review the Kelp presale" presale />
        <QuickBuyDock place="table">
          <QuickBuy amount="1" coin="SUI" form="desktop" label="Quick buy 1 SUI of Paper Moon" />
        </QuickBuyDock>
      </div>
    ),
  },
  {
    id: "qbuy-coin-mark",
    title: "Every amount keeps the button's size",
    frame: "both",
    height: 200,
    render: () => (
      <>
        <div className={styles.row}>{AMOUNTS.map((buy) => <QuickBuy form="desktop" key={buy.amount} {...buy} />)}</div>
        <div className={styles.row}>{AMOUNTS.map((buy) => <QuickBuy form="phone-post" key={buy.amount} {...buy} />)}</div>
        <div className={styles.row}>{AMOUNTS.map((buy) => <QuickBuy form="phone-card" key={buy.amount} {...buy} />)}</div>
      </>
    ),
  },
];

export default examples;
