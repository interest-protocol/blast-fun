import type { KitExample } from "../../kit/catalog/example.ts";
import { PresaleTag, SaleRaiseFigures } from "./PresaleTag.tsx";
import styles from "./PresaleTag.example.module.css";

const examples: KitExample[] = [
  { id: "presale-tag", title: "Presale tag beside the ticker", frame: "both", render: () => <span className={styles.line}><b>$KELP</b><PresaleTag /></span> },
  { id: "presale-raise-sui", title: "Raise in SUI", frame: "both", render: () => <SaleRaiseFigures presale={{ raised: "73.1K\u00a0SUI", target: "100K\u00a0SUI", backers: 214 }} /> },
  { id: "presale-raise-usdc", title: "Raise in USDC", frame: "both", render: () => <SaleRaiseFigures presale={{ raised: "$18.4K", target: "$100K", backers: 37 }} /> },
];

export default examples;
