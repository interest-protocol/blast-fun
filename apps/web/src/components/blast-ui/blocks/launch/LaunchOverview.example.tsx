import type { ReactNode } from "react";
import type { KitExample } from "../../kit/catalog/example.ts";
import { kitSlots } from "../../kit/board-slots.ts";
import { FactRows } from "../../kit/TransactionForm.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { requiredBalance, valuation } from "./launch-values.tsx";
import { LaunchOverview, MarketCapPath } from "./LaunchOverview.tsx";
import styles from "./LaunchOverview.example.module.css";

function frame(children: ReactNode) {
  return <div className={kitSlots.card + " " + styles.frame}>{children}</div>;
}

// The defaults at $0.566 per SUI: a $1K start, about 14.7x that at graduation, and a pool that opens where the curve ended.
const same = { price: "Same" };
const sui = { opening: valuation(1_805, "SUI", "0.566"), graduation: valuation(26_526, "SUI", "0.566"), pool: valuation(26_529, "SUI", "0.566"), poolPrice: same };
const unpriced = { opening: valuation(1_805, "SUI"), graduation: valuation(26_526, "SUI"), pool: valuation(24_140, "SUI"), poolPrice: { price: "9% lower", lower: true } };
const large = { opening: valuation(123_450, "USDC"), graduation: valuation(98_765_000, "USDC"), pool: valuation(98_765_000, "USDC"), poolPrice: same };

const waiting = <SkeletonText>$00.0K</SkeletonText>;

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
    render: () => frame(<><LaunchOverview opening={waiting} graduation={waiting} pool={waiting} poolPrice={null} />{needs({})}</>),
  },
  {
    id: "launch-overview-presale", title: "Presale terms", frame: "both",
    render: () => frame(<MarketCapPath figures={[["Entry MCap", valuation(500_000, "USDC", "1")], ["Pool opens at", valuation(650_000, "USDC", "1")]]} poolPrice={{ price: "30% above entry" }} />),
  },
];

export default examples;
