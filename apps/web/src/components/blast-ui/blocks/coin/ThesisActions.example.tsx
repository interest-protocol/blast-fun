import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ThesisProof } from "./ThesisActions.tsx";
import { ThesisActionsExample } from "./ThesisActions.example.client.tsx";

const TX = "https://suiscan.xyz/mainnet/tx/9xQ1111111111111111111111111111111111111111";

const examples: KitExample[] = [
  { id: "thesis-actions-reader", title: "Someone else's thesis: share, report", frame: "both", render: () => <ThesisActionsExample report="reader" /> },
  { id: "thesis-actions-visitor", title: "A visitor: report goes through sign-in", frame: "both", render: () => <ThesisActionsExample report="visitor" /> },
  { id: "thesis-actions-own", title: "Your own thesis: delete takes two presses", frame: "both", render: () => <ThesisActionsExample own /> },
  { id: "thesis-actions-share-only", title: "No report or delete: share only", frame: "both", render: () => <ThesisActionsExample /> },
  { id: "thesis-proof", title: "The on-chain proof link, on the evidence side", frame: "both", render: () => <ThesisProof href={TX} /> },
];

export default examples;
