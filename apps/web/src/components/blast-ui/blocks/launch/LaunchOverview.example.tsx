import type { ReactNode } from "react";
import type { KitExample } from "../../kit/catalog/example.ts";
import { kitSlots } from "../../kit/board-slots.ts";
import { requiredBalance, valuation } from "./launch-values.tsx";
import { LaunchUnit } from "./LaunchUnit.tsx";
import { LaunchOverview, OverviewFigures } from "./LaunchOverview.tsx";
import styles from "./LaunchOverview.example.module.css";

function frame(children: ReactNode) {
  return <div className={kitSlots.card + " " + styles.frame}>{children}</div>;
}

function required({ minimum = false, separate = false, paid = false, large = false } = {}) {
  const own = large ? 1_234_460_000_000n : minimum ? 3_500_000_000n : 1_900_000_000n;
  const quote = separate ? { symbol: "USDC", decimals: 6 } : { symbol: "SUI", decimals: 9 };
  return requiredBalance({
    finish: paid, restoring: false,
    costs: { valid: true, own, required: own + 100_000_000n, minimum, separate, buy: separate ? 1_234_560_000n : 0n, quote },
  }, true);
}

// Defaults at $0.566 per SUI: a $1.3K opening market cap and about 14.7x that at graduation.
const sui = { opening: valuation(2_296, "SUI", "0.566"), graduation: valuation(33_740, "SUI", "0.566") };
const unpriced = { opening: valuation(2_296, "SUI"), graduation: valuation(33_740, "SUI") };
const usdc = { opening: valuation(123450, "USDC"), graduation: valuation(987650, "USDC") };
const waiting = requiredBalance({ finish: false, restoring: true, costs: null }, true);

const examples: KitExample[] = [
  {
    id: "launch-overview", title: "SUI launch", frame: "both",
    render: () => frame(<LaunchOverview {...sui} required={required()} />),
  },
  {
    id: "launch-overview-large", title: "Large SUI first buy", frame: "both",
    render: () => frame(<LaunchOverview {...sui} required={required({ large: true })} />),
  },
  {
    id: "launch-overview-unpriced", title: "No dollar rate yet", frame: "both",
    render: () => frame(<LaunchOverview {...unpriced} required={required()} />),
  },
  {
    id: "launch-overview-loading", title: "Loading settings", frame: "both",
    render: () => frame(<LaunchOverview loading />),
  },
  {
    id: "launch-overview-unavailable", title: "Waiting for valid figures", frame: "both",
    render: () => frame(<LaunchOverview opening="—" graduation="—" required={waiting} />),
  },
  {
    id: "launch-overview-paid", title: "Already paid", frame: "both",
    render: () => frame(<LaunchOverview {...sui} required={required({ paid: true })} />),
  },
  {
    id: "launch-overview-minimum", title: "Minimum plus gas", frame: "both",
    render: () => frame(<LaunchOverview {...sui} required={required({ minimum: true })} />),
  },
  {
    id: "launch-overview-separate", title: "Separate first buy and gas", frame: "both",
    render: () => frame(<LaunchOverview {...usdc} required={required({ separate: true })} />),
  },
  {
    id: "launch-overview-separate-minimum", title: "First buy and minimum plus gas", frame: "both",
    render: () => frame(<LaunchOverview {...usdc} required={required({ separate: true, minimum: true })} />),
  },
  {
    id: "launch-overview-payment-pending", title: "Waiting for payment", frame: "both",
    render: () => frame(<LaunchOverview {...sui} required={waiting} />),
  },
  {
    id: "launch-overview-valuations-pending", title: "Waiting for valuations", frame: "both",
    render: () => frame(<LaunchOverview opening="—" graduation="—" required={required()} />),
  },
  {
    id: "launch-overview-presale", title: "Presale terms", frame: "both",
    render: () => frame(<OverviewFigures figures={[["Entry MCap", "$500K"], ["Launch MCap", "$650K"], ["Presale fee", <>10 <LaunchUnit symbol="SUI" /></>]]} label="Presale overview" />),
  },
];

export default examples;
