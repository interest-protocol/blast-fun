import { CoinRiskCard } from "./CoinRiskCard.tsx";
import { CoinShare } from "./CoinShareCard.tsx";
import { sampleCoin } from "../../example-coins.ts";
import type { CoinRiskModel } from "./coin-risk-card.ts";
import type { CoinShareModel } from "./coin-share-card.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const coinType = sampleCoin(0x6e1f, "NOVA");
const url = "https://blast.fun/coin/" + coinType;
const quarkType = sampleCoin(0x4c1e, "QUARK");

const low: CoinRiskModel = {
  coinType, iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, url, curveIncluded: true,
  state: "ok",
  top10: { bps: 1_480, text: "14.8%", state: "ok" },
  checks: [{ label: "Dev", value: "1.2%", state: "ok" }, { label: "Snipers", value: "0.4%", state: "ok" }, { label: "Bundle", value: "No", state: "ok" }],
  facts: [{ label: "Holders", value: "1,284" }, { label: "Market cap", value: "$48.2K" }, { label: "Liquidity", value: "$22.1K" }, { label: "Burned", value: "12.4M NOVA" }],
};

const high: CoinRiskModel = {
  ...low,
  curveIncluded: false,
  state: "risk",
  top10: { bps: 4_620, text: "46.2%", state: "risk" },
  checks: [{ label: "Largest holder", value: "18%", state: "risk" }, { label: "Dev", value: "Sold", state: "risk" }, { label: "Snipers", value: "5.2%", state: "watch" }, { label: "Bundle", value: "Yes · 12%", state: "watch" }],
  facts: [{ label: "Holders", value: "37" }, { label: "Market cap", value: "$6.1K" }],
};

const medium: CoinRiskModel = {
  ...low,
  coinType: quarkType, url: "https://blast.fun/coin/" + quarkType, symbol: "QUARK", name: "Quark Star", quote: "PIP",
  state: "watch",
  top10: { bps: 3_100, text: "31%", state: "watch" },
  checks: [{ label: "Dev", value: "6.5%", state: "watch" }],
  facts: [{ label: "Holders", value: "412" }, { label: "Market cap", value: "1.24M\u00a0PIP" }, { label: "Burned", value: "980K QUARK" }],
};

/** Only the dev is measured: the level is the headline, and the bar and chip are left off. */
const devOnly: CoinRiskModel = { ...low, top10: null, state: "ok", checks: [{ label: "Dev", value: "0.8%", state: "ok" }], facts: [{ label: "Market cap", value: "$9.4K" }] };

/** Top 10 leaves out service wallets (Blast's own, burn, routers): the headline's label says so. */
const services: CoinRiskModel = { ...low, top10: { bps: 1_480, text: "14.8%", state: "ok", excludesServices: true } };

const share: CoinShareModel = {
  coinType, iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, stage: "bonding",
  cap: "$48.2K", start: "$5.1K", end: "$69.4K", progress: 63.4, sellBurnBps: 200,
  note: "The first coin launched from orbit. Community-run, no team tokens.", url,
};

const examples: KitExample[] = [
  { id: "coin-risk-card", title: "Risk card: low", frame: "both", render: () => <CoinRiskCard model={low} /> },
  { id: "coin-risk-card-mixed", title: "Risk card: medium, other quote coin", frame: "both", render: () => <CoinRiskCard model={medium} /> },
  { id: "coin-risk-card-risky", title: "Risk card: high, dev sold, bundle found, few facts", frame: "both", render: () => <CoinRiskCard model={high} /> },
  { id: "coin-risk-card-services", title: "Risk card: Top 10 leaves out service wallets", frame: "both", render: () => <CoinRiskCard model={services} /> },
  { id: "coin-risk-card-no-top10", title: "Risk card: Top 10 not measured", frame: "both", render: () => <CoinRiskCard model={devOnly} /> },
  { id: "coin-share-open-risk", title: "Share button with the risk check", frame: "both", render: () => <CoinShare model={share} risk={low} /> },
];
export default examples;
