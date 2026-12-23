import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BoostFormExample } from "./BoostForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "boost-form", title: "A new boost", frame: "both", render: () => <BoostFormExample /> },
  { id: "boost-form-more", title: "Boosted already: add a day", frame: "both", render: () => <BoostFormExample until="24 Dec, 17:20" /> },
  { id: "boost-form-signed-out", title: "Signed out", frame: "both", render: () => <BoostFormExample signedIn={false} /> },
  { id: "boost-form-paying", title: "Waiting for the wallet", frame: "both", render: () => <BoostFormExample step="Approve in your wallet" /> },
  { id: "boost-form-short", title: "Not enough SUI", frame: "both", render: () => <BoostFormExample error="Not enough SUI in your Blast wallet. Code: promotion_cannot_pay." /> },
  { id: "boost-form-unconfirmed", title: "Paid, but the answer never came: only checks, never pays again", frame: "both", render: () => <BoostFormExample unconfirmed error="Still confirming your payment. You won’t pay twice. Code: promotion_settle_unavailable." /> },
  { id: "boost-form-closed", title: "Someone else paid for the next day first", frame: "both", render: () => <BoostFormExample until="24 Dec, 17:20" closed="You can add more from 23 Dec, 17:20." /> },
  { id: "boost-form-paid", title: "Paid", frame: "both", render: () => <BoostFormExample bought="23 Dec, 17:20" digest="9xQ1111111111111111111111111111111111111111" /> },
];

export default examples;
