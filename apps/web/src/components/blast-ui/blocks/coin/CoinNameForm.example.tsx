import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-name", title: "Available name", frame: "both", render: () => <CoinNameExample /> },
  { id: "coin-name-unchecked", title: "The check failed: Pay still works", frame: "both", render: () => <CoinNameExample start="x69army" availability="unchecked" /> },
  { id: "coin-name-checking", title: "Checking a name", frame: "both", render: () => <CoinNameExample start="x69army" availability="checking" /> },
  { id: "coin-name-taken", title: "Name someone else has", frame: "both", render: () => <CoinNameExample availability="taken" /> },
  { id: "coin-name-ticker", title: "Name that doesn't start with the ticker", frame: "both", render: () => <CoinNameExample start="pepe" availability={null} problem="Start with x69." /> },
  { id: "coin-name-signed-out", title: "Signed out", frame: "both", render: () => <CoinNameExample signedIn={false} /> },
  { id: "coin-name-paying", title: "Waiting for the wallet", frame: "both", render: () => <CoinNameExample busy /> },
  { id: "coin-name-short", title: "Not enough USDC", frame: "both", render: () => <CoinNameExample error="Not enough USDC in your Blast wallet. Code: coin_name_cannot_pay." /> },
  { id: "coin-name-bought", title: "Bought", frame: "both", render: () => <CoinNameExample start="x69army" bought /> },
];

export default examples;
