import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ThesisActions, ThesisProof } from "./ThesisActions.tsx";

const TX = "https://suiscan.xyz/mainnet/tx/9xQ1111111111111111111111111111111111111111";
const noop = () => undefined;
const copied = () => Promise.resolve(true);

const examples: KitExample[] = [
  { id: "thesis-actions-reader", title: "Someone else's thesis: share, report", frame: "both", render: () => <ThesisActions onCopyLink={copied} report={{ onReport: noop }} /> },
  { id: "thesis-actions-visitor", title: "A visitor: report goes through sign-in", frame: "both", render: () => <ThesisActions onCopyLink={copied} report={{ signInHref: "/sign-in", onSignIn: noop }} /> },
  { id: "thesis-actions-own", title: "Your own thesis: delete takes two presses", frame: "both", render: () => <ThesisActions onCopyLink={copied} onDelete={noop} /> },
  { id: "thesis-actions-share-only", title: "No report or delete: share only", frame: "both", render: () => <ThesisActions onCopyLink={copied} /> },
  { id: "thesis-proof", title: "The on-chain proof link, on the evidence side", frame: "both", render: () => <ThesisProof href={TX} /> },
];

export default examples;
