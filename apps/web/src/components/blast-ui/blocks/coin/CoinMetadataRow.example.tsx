import { FollowExample, FollowIconExample, FollowRetryExample, RowFollowExample } from "./CoinMetadataRow.example.client.tsx";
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
    render: () => <CoinMetadataRow metadata={<CoinProjectLinks links={links} share={share} follow={<FollowIconExample />} />} /> },
  { id: "coin-project-links-followed", title: "Project links, coin followed", frame: "both",
    render: () => <CoinMetadataRow metadata={<CoinProjectLinks links={links} share={share} follow={<FollowIconExample initial />} />} /> },
  { id: "coin-project-links-follow-retry", title: "Project links, followed coins failed to load", frame: "both",
    render: () => <CoinMetadataRow metadata={<CoinProjectLinks links={links} share={share} follow={<FollowRetryExample />} />} /> },
  { id: "coin-follow-alone", title: "Follow on a coin with no share card or links", frame: "both",
    render: () => <CoinMetadataRow metadata={<CoinProjectLinks links={[]} follow={<FollowIconExample />} />} /> },
  { id: "coin-follow-row", title: "Follow on a coin's row: to follow, followed, on its way", frame: "desktop", render: () => <RowFollowExample /> },
];

export default examples;
