import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinNameDemo } from "./CoinNameDemo.example.client.tsx";
import { CoinPromotionsExample } from "./CoinPromotions.example.client.tsx";

const named = (name: string) => ({ live: { name, url: `https://blast.fun/coin/${name}`, until: "18 Dec 2027" } });

const examples: KitExample[] = [
  { id: "coin-promotions", title: "Nothing bought yet", frame: "both", render: () => <CoinPromotionsExample /> },
  { id: "coin-promotions-live", title: "Boosted, with a name: both can be paid for again", frame: "both", render: () => <CoinPromotionsExample boost={{ until: "23 Dec, 17:20" }} name={named("x69")} /> },
  { id: "coin-promotions-ahead", title: "Boosted, and the next day is paid for too", frame: "both", render: () => <CoinPromotionsExample boost={{ until: "24 Dec, 17:20", opens: "23 Dec, 17:20", closed: true }} name={named("x69armyoftheuniverse")} /> },
  { id: "coin-promotions-full", title: "All four spots are taken by other coins", frame: "both", render: () => <CoinPromotionsExample boost={{ opens: "17:20", closed: true }} /> },
  { id: "coin-promotions-confirming", title: "The reader paid, and the answer is not in yet", frame: "both", render: () => <CoinPromotionsExample boost={{ unconfirmed: true }} /> },
  { id: "coin-promotions-pending", title: "Reading both", frame: "both", render: () => <CoinPromotionsExample boost="pending" name="pending" /> },
  { id: "coin-promotions-boost-only", title: "A coin that can't have a name", frame: "both", render: () => <CoinPromotionsExample name={null} /> },
  { id: "coin-promotions-name-only", title: "Boosts closed", frame: "both", render: () => <CoinPromotionsExample boost={null} /> },
  { id: "coin-promotions-boost-open", title: "Boost, open", frame: "both", height: 640, render: () => <CoinPromotionsExample opened="boost" /> },
  { id: "coin-promotions-name-open", title: "Get a name, open", frame: "both", height: 640, render: () => <CoinPromotionsExample opened="name" /> },
  { id: "coin-name-demo-nogas", title: "NOGAS: try the whole name purchase (nothing is paid)", frame: "both", height: 640, render: () => <CoinNameDemo /> },
];

export default examples;
