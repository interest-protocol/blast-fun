import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BoostFormExample } from "./BoostForm.example.client.tsx";

const act = () => {};

const examples: KitExample[] = [
  { id: "boost-form", title: "A new boost", frame: "both", render: () => <BoostFormExample /> },
  { id: "boost-form-more", title: "Boosted already: add a day", frame: "both", render: () => <BoostFormExample until="24 Dec, 17:20" /> },
  { id: "boost-form-signed-out", title: "Signed out", frame: "both", render: () => <BoostFormExample signedIn={false} /> },
  { id: "boost-form-paying", title: "Waiting for the wallet", frame: "both", render: () => <BoostFormExample step="Approve in your wallet" /> },
  { id: "boost-form-short", title: "Not enough SUI: a press reads the balance again", frame: "both", render: () => <BoostFormExample block={{ reason: "Not enough SUI", tone: "wrong", goTo: act }} error="Add SUI to your Blast wallet. Code: promotion_cannot_pay." /> },
  { id: "boost-form-failed", title: "The payment failed", frame: "both", render: () => <BoostFormExample press="retry" error="The payment didn’t go through. Nothing was sent. Code: service_unavailable." /> },
  { id: "boost-form-small", title: "A coin too small to boost", frame: "both", render: () => <BoostFormExample block={{ reason: "This coin can’t be boosted", tone: "wrong", goTo: act }} error="A boost needs a $1,000 market cap and a clean name. Code: promotion_coin_not_eligible." /> },
  { id: "boost-form-unconfirmed", title: "Paid, but the answer never came: only checks, never pays again", frame: "both", render: () => <BoostFormExample press="check" error="Still confirming your payment. You won’t pay twice. Code: promotion_settle_unavailable." /> },
  { id: "boost-form-taken", title: "Other coins took every spot", frame: "both", render: () => <BoostFormExample block={{ reason: "All spots are taken" }} note="Next spot opens 17:20." /> },
  { id: "boost-form-closed", title: "Someone else paid for the next day first", frame: "both", render: () => <BoostFormExample until="24 Dec, 17:20" block={{ reason: "Add more from 23 Dec, 17:20" }} /> },
  { id: "boost-form-paid", title: "Paid", frame: "both", render: () => <BoostFormExample bought="23 Dec, 17:20" digest="9xQ1111111111111111111111111111111111111111" /> },
];

export default examples;
