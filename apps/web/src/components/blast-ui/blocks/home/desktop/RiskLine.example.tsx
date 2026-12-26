import type { KitExample } from "../../../kit/catalog/example.ts";
import styles from "./DesktopCoinRow.module.css";
import { RiskLine } from "./RiskLine.tsx";

const examples: KitExample[] = [
  {
    id: "risk-line", title: "Risk: every level, with a reason, and still being read", frame: "desktop", height: 260,
    render: () => <section className={styles.details}>
      {["Low", "Medium", "High", "Extreme", "Unrated"].map(level => <RiskLine key={level} level={level} />)}
      <RiskLine level="High" reason="Team unlocked" />
      <RiskLine level={null} />
    </section>,
  },
];

export default examples;
