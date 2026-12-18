import { CoinRiskCard } from "./CoinRiskCard.tsx";
import { CoinShare } from "./CoinShareCard.tsx";
import type { CoinRiskModel } from "./coin-risk-card.ts";
import type { CoinShareModel } from "./coin-share-card.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const coinType = "0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA";
const url = "https://blast.fun/coin/" + coinType;

const clean: CoinRiskModel = {
  coinType, iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, url, curveIncluded: true,
  verdict: { word: "Clean", state: "ok", spoken: "Clean on top 10, dev and snipers" },
  top10: { bps: 1_480, text: "14.8%", state: "ok" },
  checks: [{ label: "Dev", value: "1.2%", state: "ok" }, { label: "Snipers", value: "0.4%", state: "ok" }],
  facts: [{ label: "Holders", value: "1,284" }, { label: "Market cap", value: "$48.2K" }, { label: "Liquidity", value: "$22.1K" }, { label: "Burned", value: "12.4M NOVA" }],
};

const risky: CoinRiskModel = {
  ...clean,
  curveIncluded: false,
  verdict: { word: "Risky", state: "risk", spoken: "Risky on top 10 and dev" },
  top10: { bps: 4_620, text: "46.2%", state: "risk" },
  checks: [{ label: "Dev", value: "Sold", state: "risk" }],
  facts: [{ label: "Holders", value: "37" }, { label: "Market cap", value: "$6.1K" }],
};

const mixed: CoinRiskModel = {
  ...clean,
  symbol: "QSUI", name: "Quantum SUI", quote: "ONE",
  verdict: { word: "Mixed", state: "watch", spoken: "Mixed on top 10 and dev" },
  top10: { bps: 3_100, text: "31%", state: "watch" },
  checks: [{ label: "Dev", value: "6.5%", state: "watch" }],
  facts: [{ label: "Holders", value: "412" }, { label: "Market cap", value: "1.24M\u00a0ONE" }, { label: "Burned", value: "980K QSUI" }],
};

/** Only the dev is measured: the verdict is the headline, and the bar and chip are left off. */
const devOnly: CoinRiskModel = { ...clean, top10: null, verdict: { word: "Clean", state: "ok", spoken: "Clean on dev" }, checks: [{ label: "Dev", value: "0.8%", state: "ok" }], facts: [{ label: "Market cap", value: "$9.4K" }] };

/** Top 10 leaves out service wallets (Blast's own, burn, routers): the headline's label says so. */
const services: CoinRiskModel = { ...clean, top10: { bps: 1_480, text: "14.8%", state: "ok", excludesServices: true } };

const share: CoinShareModel = {
  coinType, iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, stage: "bonding",
  cap: "$48.2K", start: "$5.1K", end: "$69.4K", progress: 63.4, sellBurnBps: 200,
  note: "The first coin launched from orbit. Community-run, no team tokens.", url,
};

const examples: KitExample[] = [
  { id: "coin-risk-card", title: "Risk check: clean", frame: "both", render: () => <CoinRiskCard model={clean} /> },
  { id: "coin-risk-card-mixed", title: "Risk check: mixed, other quote coin", frame: "both", render: () => <CoinRiskCard model={mixed} /> },
  { id: "coin-risk-card-risky", title: "Risk check: risky, dev sold, few facts", frame: "both", render: () => <CoinRiskCard model={risky} /> },
  { id: "coin-risk-card-services", title: "Risk check: Top 10 leaves out service wallets", frame: "both", render: () => <CoinRiskCard model={services} /> },
  { id: "coin-risk-card-no-top10", title: "Risk check: Top 10 not measured", frame: "both", render: () => <CoinRiskCard model={devOnly} /> },
  { id: "coin-share-open-risk", title: "Share button with the risk check", frame: "both", render: () => <CoinShare model={share} risk={clean} /> },
];
export default examples;
