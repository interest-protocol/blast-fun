import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinMetadataRow } from "./CoinMetadataRow.tsx";

const examples: KitExample[] = [
  { id: "coin-details", title: "Token details", frame: "both", render: () => <CoinMetadataRow metadata={<span>JOEY · 0xbcd7…4944</span>} stats={<span>293 holders</span>} /> },
];

export default examples;
