import type { KitExample } from "../../kit/catalog/example.ts";
import { PresaleLead, PresaleTag, SaleRaiseFigures } from "./PresaleTag.tsx";
import styles from "./PresaleTag.example.module.css";

const examples: KitExample[] = [
  { id: "presale-tag", title: "Presale tag beside the ticker", frame: "both", render: () => <span className={styles.line}><b>$KELP</b><PresaleTag /></span> },
  { id: "presale-lead", title: "Presale pill leading the fill on the meta line", frame: "both", render: () => <PresaleLead><span className="num">73%</span></PresaleLead> },
  { id: "presale-allowlist", title: "A presale with an allowlist", frame: "both", render: () => <PresaleLead allowlisted><span className="num">73%</span></PresaleLead> },
  { id: "presale-raise-sui", title: "Raise in SUI", frame: "both", render: () => <SaleRaiseFigures presale={{ raised: "73.1K\u00a0SUI", target: "100K\u00a0SUI", backers: 214, clock: "6h left" }} /> },
  { id: "presale-raise-usdc", title: "Raise in USDC", frame: "both", render: () => <SaleRaiseFigures presale={{ raised: "$18.4K", target: "$100K", backers: 37, clock: "Funded" }} /> },
];

export default examples;
