import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BoostFormExample } from "./BoostForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "boost-form", title: "A new boost", frame: "both", render: () => <BoostFormExample /> },
  { id: "boost-form-last", title: "The last free spot", frame: "both", render: () => <BoostFormExample place={5} /> },
  { id: "boost-form-more", title: "Boosted already: add a day", frame: "both", render: () => <BoostFormExample until="24 Dec, 17:20" /> },
  { id: "boost-form-signed-out", title: "Signed out", frame: "both", render: () => <BoostFormExample signedIn={false} /> },
  { id: "boost-form-paying", title: "Waiting for the wallet", frame: "both", render: () => <BoostFormExample step="Approve in your wallet" /> },
  { id: "boost-form-short", title: "Not enough SUI", frame: "both", render: () => <BoostFormExample error="Not enough SUI in your Blast wallet. Code: promotion_cannot_pay." /> },
  { id: "boost-form-paid", title: "Paid", frame: "both", render: () => <BoostFormExample bought="23 Dec, 17:20" /> },
];

export default examples;
