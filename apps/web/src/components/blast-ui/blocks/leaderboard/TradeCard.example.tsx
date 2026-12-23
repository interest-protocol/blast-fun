import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleCard } from "./Leaderboard.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "leaderboard-card-owner",
    title: "Share my trade",
    frame: "both",
    render: () => <ExampleCard state="owner" />,
  },
  {
    id: "leaderboard-card-sale",
    title: "One buy, sold in profit",
    frame: "both",
    render: () => <ExampleCard state="win" />,
  },
  {
    id: "leaderboard-card-five",
    title: "Five buys, with the average entry",
    frame: "both",
    render: () => <ExampleCard state="five" />,
  },
  {
    id: "leaderboard-card-loss",
    title: "Sold at a loss",
    frame: "both",
    render: () => <ExampleCard state="loss" />,
  },
  {
    id: "leaderboard-card-part",
    title: "Second part of a position sold",
    frame: "both",
    render: () => <ExampleCard state="part" />,
  },
  {
    id: "leaderboard-card-presale",
    title: "Bought in the presale",
    frame: "both",
    render: () => <ExampleCard state="presale" />,
  },
  {
    id: "leaderboard-card-tiny",
    title: "Long ticker, a few cents",
    frame: "both",
    render: () => <ExampleCard state="tiny" />,
  },
  {
    id: "leaderboard-card-crowd",
    title: "Forty buys",
    frame: "both",
    render: () => <ExampleCard state="crowd" />,
  },
  {
    id: "leaderboard-card-unknown",
    title: "Buys not known: cost and sale only",
    frame: "both",
    render: () => <ExampleCard state="unknown" />,
  },
  {
    id: "leaderboard-card-account",
    title: "Account’s trade",
    frame: "both",
    render: () => <ExampleCard state="account" />,
  },
  {
    id: "leaderboard-card-account-owner",
    title: "Share my account’s trade",
    frame: "both",
    render: () => <ExampleCard state="account-owner" />,
  },
];
export default examples;
