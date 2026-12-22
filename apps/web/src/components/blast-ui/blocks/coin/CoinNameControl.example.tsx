import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinNameControlExample } from "./CoinNameControl.example.client.tsx";
import { CoinNameDemo } from "./CoinNameDemo.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-name-control", title: "Coin without a name: Get a name", frame: "both", render: () => <CoinNameControlExample /> },
  { id: "coin-name-control-open", title: "Get a name, open", frame: "both", height: 640, render: () => <CoinNameControlExample opened /> },
  { id: "coin-name-control-pending", title: "Reading the coin's name", frame: "both", render: () => <CoinNameControlExample pending /> },
  { id: "coin-name-control-named", title: "Coin with a name: get another, or copy its link", frame: "both", render: () => <CoinNameControlExample named="x69" /> },
  { id: "coin-name-control-long", title: "Coin whose shortest name is the longest allowed", frame: "both", render: () => <CoinNameControlExample named="x69armyoftheuniverse" /> },
  { id: "coin-name-control-closed", title: "Names closed: only the link", frame: "both", render: () => <CoinNameControlExample named="x69" closed /> },
  { id: "coin-name-demo-nogas", title: "NOGAS: try the whole purchase (nothing is paid)", frame: "both", height: 640, render: () => <CoinNameDemo /> },
];

export default examples;
