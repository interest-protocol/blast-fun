import { readableUsdPrice } from "../../../lib/market-format.ts";
import { PhoneMoonRow, DesktopRadRow } from "./example-rows.tsx";
import type { KitExample } from "./catalog/example.ts";
import { Price } from "./Price.tsx";
import styles from "./Tag.example.module.css";

const PRICES = ["1234.5", "0.36", "0.00012", "0.000000000163"] as const;

const examples: KitExample[] = [
  {
    // Paper Moon's $0.0₅94, read out as "Price $0.0000094".
    id: "price-row-phone",
    title: "Phone rich row, five zeros",
    frame: "phone",
    height: 80,
    render: () => <PhoneMoonRow />,
  },
  {
    // Radial's $0.0₄126.
    id: "price-row-desktop",
    title: "Desktop rich row, four zeros",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow />,
  },
  {
    id: "price-range",
    title: "A dollar up, cents, no subscript, nine zeros",
    frame: "both",
    height: 96,
    render: () => (
      <div className={styles.row}>
        {PRICES.map((usd) => (
          <span className="k-row-sub lr-l2" key={usd}><Price form="phone" text={readableUsdPrice(usd)} /></span>
        ))}
        {PRICES.map((usd) => (
          <span className="lr2-l2" key={`d${usd}`}><Price form="desktop" text={readableUsdPrice(usd)} /></span>
        ))}
      </div>
    ),
  },
];

export default examples;
