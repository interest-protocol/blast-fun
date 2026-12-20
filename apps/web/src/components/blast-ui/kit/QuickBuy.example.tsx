import { PhoneMoonRow, DesktopRadRow } from "./example-rows.tsx";
import type { KitExample } from "./catalog/example.ts";
import { QuickBuy, QuickBuyDock } from "./QuickBuy.tsx";
import styles from "./Tag.example.module.css";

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
        <QuickBuy amount="0.5" form="desktop" label="Quick buy 0.5 SUI of Paper Moon" />
        <QuickBuy amount="10" coin="SUI" form="phone" label="Buy 10 SUI · Review the Kelp presale" presale />
        <QuickBuyDock place="table">
          <QuickBuy amount="1" coin="SUI" form="desktop" label="Quick buy 1 SUI of Paper Moon" />
        </QuickBuyDock>
      </div>
    ),
  },
  {
    // A thesis row's Buy: the pay coin as its logo after the amount.
    id: "qbuy-coin-mark",
    title: "Thesis Buy with the coin's logo",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <QuickBuy coinMark amount="0.01" coin="SUI" form="desktop" label="Quick buy 0.01 SUI of Nogas" />
        <QuickBuy coinMark amount="0.01" coin="SUI" form="phone-post" label="Quick buy 0.01 SUI of Nogas" />
        <QuickBuy coinMark amount="25" coin="USDC" form="desktop" label="Quick buy 25 USDC of Nogas" />
      </div>
    ),
  },
];

export default examples;
