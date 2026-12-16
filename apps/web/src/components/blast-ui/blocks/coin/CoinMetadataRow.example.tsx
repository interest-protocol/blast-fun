import { FollowExample } from "./CoinMetadataRow.example.client.tsx";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinMetadataRow, CoinProjectLinks } from "./CoinMetadataRow.tsx";

const examples: KitExample[] = [
  { id: "coin-details", title: "Token details", frame: "both", render: () => <CoinMetadataRow metadata={<span>JOEY · 0xbcd7…4944</span>} stats={<span>293 holders</span>} /> },
  { id: "coin-project-links", title: "Project links", frame: "both", render: () => <CoinMetadataRow metadata={
    <CoinProjectLinks links={["Website", "Docs", "Audit", "X", "Telegram"].map(label => ({ label, url: "https://example.com/" + label.toLowerCase() }))}><FollowExample /></CoinProjectLinks>
  } /> },
];

export default examples;
