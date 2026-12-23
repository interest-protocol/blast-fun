import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-name", title: "Available name", frame: "both", render: () => <CoinNameExample /> },
  { id: "coin-name-unchecked", title: "The check failed: Pay still works", frame: "both", render: () => <CoinNameExample start="x69army" availability="unchecked" /> },
  { id: "coin-name-checking", title: "Checking a name", frame: "both", render: () => <CoinNameExample start="x69army" availability="checking" /> },
  { id: "coin-name-taken", title: "Name someone else has", frame: "both", render: () => <CoinNameExample availability="taken" /> },
  { id: "coin-name-ticker", title: "Name that doesn't start with the ticker", frame: "both", render: () => <CoinNameExample start="pepe" availability={null} problem={{ reason: "Start with x69", todo: "Try x69army." }} /> },
  { id: "coin-name-signed-out", title: "Signed out", frame: "both", render: () => <CoinNameExample signedIn={false} /> },
  { id: "coin-name-paying", title: "Waiting for the wallet", frame: "both", render: () => <CoinNameExample step="Approve in your wallet" /> },
  { id: "coin-name-empty", title: "No name yet", frame: "both", render: () => <CoinNameExample start="" availability={null} problem={{ reason: "Enter a name", todo: "Use lowercase letters and numbers, up to 20." }} /> },
  { id: "coin-name-short", title: "Not enough USDC", frame: "both", render: () => <CoinNameExample block={{ reason: "Not enough USDC", tone: "wrong" }} error="Add USDC to your Blast wallet. Code: coin_name_cannot_pay." /> },
  { id: "coin-name-closed", title: "Sales closed while the form was open", frame: "both", render: () => <CoinNameExample block={{ reason: "Names aren’t on sale" }} /> },
  { id: "coin-name-failed", title: "The payment failed", frame: "both", render: () => <CoinNameExample press="retry" error="The payment didn’t go through. Nothing was sent. Code: service_unavailable." /> },
  { id: "coin-name-unconfirmed", title: "Paid, and the answer is not in yet", frame: "both", render: () => <CoinNameExample press="check" error="Still confirming your payment. You won’t pay twice. Code: coin_name_pending." /> },
  { id: "coin-name-bought", title: "Bought", frame: "both", render: () => <CoinNameExample start="x69army" bought /> },
];

export default examples;
