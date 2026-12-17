import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PositionWell } from "./PositionWell.tsx";
import styles from "./ThesisPost.example.module.css";

const examples: KitExample[] = [
  {
    id: "position-well",
    title: "Wells: a holding, a coin link with a footer, compact figures",
    frame: "both",
    render: () => (
      <div className={styles.wells}>
        <PositionWell position={{ title: "Holder #3", sub: "1.2% of supply", stats: [{ label: "Position", value: "$1,480" }, { label: "Profit", value: "+42.1%", tone: "up" }] }} />
        <PositionWell compact href="#qsui" label="QSUI, market cap $13.6K, +24.1%" foot={<span>Bonding curve 43%</span>}
          position={{ title: "$QSUI", sub: "Quantum Sui", stats: [{ label: "MC", value: "$13.6K" }, { label: "24h", value: "+24.1%", tone: "up" }] }} />
        <PositionWell compact position={{ title: "$WAL", sub: "Walrus", stats: [{ label: "Price", value: "$0.4213" }, { label: "24h", value: null }] }} />
      </div>
    ),
  },
];

export default examples;
