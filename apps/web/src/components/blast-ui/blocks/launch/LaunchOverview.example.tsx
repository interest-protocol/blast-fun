import type { ReactNode } from "react";
import type { KitExample } from "../../kit/catalog/example.ts";
import { kitSlots } from "../../kit/board-slots.ts";
import { FactRows } from "../../kit/TransactionForm.tsx";
import { requiredBalance, valuation } from "./launch-values.tsx";
import { LaunchUnit } from "./LaunchUnit.tsx";
import { LaunchOverview, OverviewFigures } from "./LaunchOverview.tsx";
import styles from "./LaunchOverview.example.module.css";

function frame(children: ReactNode) {
  return <div className={kitSlots.card + " " + styles.frame}>{children}</div>;
}

// Defaults at $0.566 per SUI: a $1.3K opening market cap, about 14.7x that at graduation, and less in the pool once unsold tokens are burned.
const burned = { price: "Same", supply: "21% burned", why: "Unsold tokens are burned at graduation, so the market cap drops while the price stays the same." };
const lower = { price: "9% lower", lower: true, supply: "19% burned", why: "The pool opens 9% below the last curve price, and unsold tokens are burned, which lowers the market cap." };
const sui = { opening: valuation(2_296, "SUI", "0.566"), graduation: valuation(33_740, "SUI", "0.566"), pool: valuation(26_540, "SUI", "0.566"), poolPrice: burned };
const unpriced = { opening: valuation(2_296, "SUI"), graduation: valuation(33_740, "SUI"), pool: valuation(26_540, "SUI"), poolPrice: lower };
const large = { opening: valuation(123_450, "USDC"), graduation: valuation(98_765_000, "USDC"), pool: valuation(77_650_000, "USDC"), poolPrice: burned };

/** What the wallet needs, in its row above the button. */
function needs({ minimum = false, separate = false, paid = false, pending = false }) {
  const own = minimum ? 3_500_000_000n : 1_900_000_000n;
  const quote = separate ? { symbol: "USDC", decimals: 6 } : { symbol: "SUI", decimals: 9 };
  const value = requiredBalance({
    finish: paid, restoring: pending,
    costs: { valid: true, own, required: own + 100_000_000n, minimum, separate, buy: separate ? 1_234_560_000n : 0n, quote },
  });
  return <FactRows rows={[{ label: "Required balance", value, total: true }]} />;
}

const examples: KitExample[] = [
  {
    id: "launch-overview", title: "SUI launch", frame: "both",
    render: () => frame(<LaunchOverview {...sui} />),
  },
  {
    id: "launch-overview-unpriced", title: "No dollar rate yet", frame: "both",
    render: () => frame(<LaunchOverview {...unpriced} />),
  },
  {
    id: "launch-overview-large", title: "Large market caps", frame: "both",
    render: () => frame(<LaunchOverview {...large} />),
  },
  {
    id: "launch-overview-loading", title: "Loading settings", frame: "both",
    render: () => frame(<LaunchOverview loading />),
  },
  {
    id: "launch-overview-unavailable", title: "Supply over 100%", frame: "both",
    render: () => frame(<LaunchOverview opening="—" graduation="—" pool="—" poolPrice={null} />),
  },
  {
    id: "launch-overview-paid", title: "Already paid", frame: "both",
    render: () => frame(<><LaunchOverview {...sui} />{needs({ paid: true })}</>),
  },
  {
    id: "launch-overview-minimum", title: "Minimum plus gas", frame: "both",
    render: () => frame(<><LaunchOverview {...sui} />{needs({ minimum: true })}</>),
  },
  {
    id: "launch-overview-separate", title: "Separate first buy and gas", frame: "both",
    render: () => frame(<><LaunchOverview {...large} />{needs({ separate: true })}</>),
  },
  {
    id: "launch-overview-separate-minimum", title: "First buy and minimum plus gas", frame: "both",
    render: () => frame(<><LaunchOverview {...large} />{needs({ separate: true, minimum: true })}</>),
  },
  {
    id: "launch-overview-payment-pending", title: "Waiting for payment", frame: "both",
    render: () => frame(<><LaunchOverview {...sui} />{needs({ pending: true })}</>),
  },
  {
    id: "launch-overview-valuations-pending", title: "Waiting for valuations", frame: "both",
    render: () => frame(<><LaunchOverview opening="—" graduation="—" pool="—" poolPrice={null} />{needs({})}</>),
  },
  {
    id: "launch-overview-presale", title: "Presale terms", frame: "both",
    render: () => frame(<OverviewFigures figures={[["Entry MCap", "$500K"], ["Launch MCap", "$650K"], ["Presale fee", <>10 <LaunchUnit symbol="SUI" /></>]]} label="Presale overview" />),
  },
];

export default examples;
