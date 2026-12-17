import { CoinShare, CoinShareCard } from "./CoinShareCard.tsx";
import type { CoinShareModel } from "./coin-share-card.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const bonding: CoinShareModel = {
  coinType: "0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA",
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
  url: "https://blast.fun/coin/0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA",
};

const quoted: CoinShareModel = {
  ...bonding,
  coinType: "0x4c1e8b2a9d3f5e6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a::qsui::QSUI",
  symbol: "QSUI",
  name: "Quantum SUI",
  quote: "ONE",
  cap: "1.24M\u00a0ONE",
  start: "180K\u00a0ONE",
  end: "2.9M\u00a0ONE",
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
