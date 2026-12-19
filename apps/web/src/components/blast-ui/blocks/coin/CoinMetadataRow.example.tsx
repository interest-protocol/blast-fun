import { FollowExample } from "./CoinMetadataRow.example.client.tsx";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinMetadataRow, CoinProjectLinks } from "./CoinMetadataRow.tsx";
import type { CoinShareModel } from "./coin-share-card.ts";

const URLS: Readonly<Record<string, string>> = {
  Website: "https://www.meridian.finance/", Docs: "https://docs.meridian.finance/", Audit: "https://meridian.finance/audit.pdf",
  X: "https://x.com/meridianfx", Telegram: "https://t.me/meridianfx",
};
const links = ["Website", "X", "Telegram"].map(label => ({ label, url: URLS[label]! }));
const share: CoinShareModel = {
  coinType: "0x6e1f::nova::NOVA", iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, stage: "bonding",
  cap: "$48.2K", start: null, end: null, progress: 63, sellBurnBps: null, note: "", url: "https://blast.fun/c/7Qm2xK",
};

const examples: KitExample[] = [
  { id: "coin-details", title: "Token details", frame: "both", render: () => <CoinMetadataRow metadata={<span>JOEY · 0xbcd7…4944</span>} stats={<span>293 holders</span>} /> },
  { id: "coin-project-links", title: "Project links", frame: "both", render: () => <CoinMetadataRow metadata={
    <CoinProjectLinks links={["Website", "Docs", "Audit", "X", "Telegram"].map(label => ({ label, url: URLS[label]! }))}><FollowExample /></CoinProjectLinks>
  } /> },
  { id: "coin-project-links-share", title: "Project links with share card and short link", frame: "both",
    render: () => <CoinMetadataRow metadata={<CoinProjectLinks links={links} share={share} />} /> },
];

export default examples;
