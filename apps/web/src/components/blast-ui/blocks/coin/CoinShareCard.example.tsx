import { sampleCoin } from "../../example-coins.ts";
import { CoinShare } from "./CoinShare.tsx";
import { CoinShareCard } from "./CoinShareCard.tsx";
import type { CoinShareModel } from "./coin-share-card.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

/** As long as real coins': the card's QR code holds them. */
const coinType = sampleCoin(0x6e1f, "NOVA");
const quarkType = sampleCoin(0x4c1e, "QUARK");

const bonding: CoinShareModel = {
  coinType,
  iconUrl: null,
  symbol: "NOVA",
  name: "Nova Rocket",
  quote: null,
  stage: "bonding",
  cap: "$48.2K",
  start: "$5.1K",
  end: "$69.4K",
  progress: 63.4,
  sellBurnBps: null,
  note: "The first coin launched from orbit. Community-run, no team tokens.",
  url: "https://blast.fun/coin/" + coinType,
};

const quoted: CoinShareModel = {
  ...bonding,
  coinType: quarkType,
  url: "https://blast.fun/coin/" + quarkType,
  symbol: "QUARK",
  name: "Quark Star",
  quote: "PIP",
  cap: "1.24M\u00a0PIP",
  start: "180K\u00a0PIP",
  end: "2.9M\u00a0PIP",
  progress: 41,
  sellBurnBps: 200,
  note: "",
};

const graduated: CoinShareModel = { ...bonding, stage: "graduated", cap: "$1.82M", progress: 100, note: "" };

const examples: KitExample[] = [
  { id: "coin-share-card", title: "Bonding coin", frame: "both", render: () => <CoinShareCard model={bonding} /> },
  { id: "coin-share-card-quote", title: "Other quote coin with sell burn", frame: "both", render: () => <CoinShareCard model={quoted} /> },
  { id: "coin-share-card-graduated", title: "Graduated coin", frame: "both", render: () => <CoinShareCard model={graduated} /> },
  { id: "coin-share-card-long", title: "Long ticker and full line", frame: "both",
    render: () => <CoinShareCard model={{ ...bonding, symbol: "SUPERLONGTICKER", name: null, cap: "$12.35B", note: "W".repeat(10) + " fits two lines however wide the letters are, up to the ninety-six limit." }} /> },
  { id: "coin-share-open", title: "Share button", frame: "both", render: () => <CoinShare model={quoted} /> },
];
export default examples;
