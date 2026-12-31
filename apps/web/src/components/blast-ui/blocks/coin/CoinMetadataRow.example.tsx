import { FollowExample, FollowIconExample, FollowRetryExample, RowFollowExample } from "./CoinMetadataRow.example.client.tsx";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinActions, CoinDetailsRow, CoinProjectLinks } from "./CoinMetadataRow.tsx";
import type { CoinShareModel } from "./coin-share-card.ts";

const URLS: Readonly<Record<string, string>> = {
  Website: "https://www.meridian.finance/", Docs: "https://docs.meridian.finance/", Audit: "https://meridian.finance/audit.pdf",
  X: "https://x.com/meridianfx", Telegram: "https://t.me/meridianfx",
};
const share: CoinShareModel = {
  coinType: "0x6e1f::nova::NOVA", iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, stage: "bonding",
  cap: "$48.2K", start: null, end: null, progress: 63, sellBurnBps: null, note: "", url: "https://blast.fun/c/7Qm2xK",
};

const examples: KitExample[] = [
  { id: "coin-project-links", title: "Every kind of project link, then the explorer", frame: "both",
    render: () => <CoinProjectLinks coinType={share.coinType} links={["Website", "Docs", "Audit", "X", "Telegram"].map(label => ({ label, url: URLS[label]! }))} /> },
  { id: "coin-project-links-none", title: "A coin that names no links keeps its explorer", frame: "both",
    render: () => <CoinProjectLinks coinType={share.coinType} links={[]} /> },
  { id: "coin-actions", title: "Header actions: follow, share and a small window", frame: "both",
    render: () => <CoinActions share={share} floating follow={<FollowIconExample />} /> },
  { id: "coin-actions-followed", title: "Header actions, coin followed", frame: "both",
    render: () => <CoinActions share={share} floating follow={<FollowIconExample initial />} /> },
  { id: "coin-actions-waiting", title: "Header actions while the card waits for a price", frame: "both",
    render: () => <CoinActions sharePending floating follow={<FollowIconExample />} /> },
  { id: "coin-actions-follow-retry", title: "Header actions, followed coins failed to load", frame: "both",
    render: () => <CoinActions share={share} floating follow={<FollowRetryExample />} /> },
  { id: "coin-details", title: "What a narrow screen keeps in Coin details", frame: "both",
    render: () => <CoinDetailsRow meta={{ addresses: <span>JOEY · 0xbcd7…4944</span>, chips: null, more: <FollowExample /> }} /> },
  { id: "coin-follow-row", title: "Follow on a coin's row: to follow, followed, on its way", frame: "desktop", render: () => <RowFollowExample /> },
];

export default examples;
