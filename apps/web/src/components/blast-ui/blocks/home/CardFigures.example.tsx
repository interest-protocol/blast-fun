import type { KitExample } from "../../kit/catalog/example.ts";
import { SaleHeadline } from "./CardFigures.tsx";

const examples: KitExample[] = [
  { id: "sale-headline-sui", title: "Presale card headline in SUI", frame: "both", render: () => <SaleHeadline presale={{ raised: "18K\u00a0SUI", target: "100K\u00a0SUI", backers: 23, clock: "6h left" }} /> },
  { id: "sale-headline-usdc", title: "Presale card headline in USDC", frame: "both", render: () => <SaleHeadline presale={{ raised: "$40K", target: "$40K", backers: 388, clock: "Funded" }} /> },
];

export default examples;
