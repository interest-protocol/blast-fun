import type { ReactNode } from "react";
import type { KitExample } from "../../kit/catalog/example.ts";
import { kitSlots } from "../../kit/board-slots.ts";
import { valuation } from "./launch-values.tsx";
import { LaunchUnit } from "./LaunchUnit.tsx";
import { LaunchOverview, OverviewFigures } from "./LaunchOverview.tsx";
import styles from "./LaunchOverview.example.module.css";

function frame(children: ReactNode) {
  return <div className={kitSlots.card + " " + styles.frame}>{children}</div>;
}

// Defaults at $0.566 per SUI: a $1.3K opening market cap, about 14.7x that at graduation, and less in the pool once unsold tokens are burned.
const sui = { opening: valuation(2_296, "SUI", "0.566"), graduation: valuation(33_740, "SUI", "0.566"), pool: valuation(26_540, "SUI", "0.566") };
const unpriced = { opening: valuation(2_296, "SUI"), graduation: valuation(33_740, "SUI"), pool: valuation(26_540, "SUI") };
const large = { opening: valuation(123_450, "USDC"), graduation: valuation(98_765_000, "USDC"), pool: valuation(77_650_000, "USDC") };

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
    render: () => frame(<LaunchOverview opening="—" graduation="—" pool="—" />),
  },
  {
    id: "launch-overview-presale", title: "Presale terms", frame: "both",
    render: () => frame(<OverviewFigures figures={[["Entry MCap", "$500K"], ["Launch MCap", "$650K"], ["Presale fee", <>10 <LaunchUnit symbol="SUI" /></>]]} label="Presale overview" />),
  },
];

export default examples;
