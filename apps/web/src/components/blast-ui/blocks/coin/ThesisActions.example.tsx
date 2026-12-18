import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ThesisActions } from "./ThesisActions.tsx";

const TX = "https://suiscan.xyz/mainnet/tx/9xQ1111111111111111111111111111111111111111";
const noop = () => undefined;

const examples: KitExample[] = [
  { id: "thesis-actions-reader", title: "Someone else's thesis: copy link, transaction, report", frame: "both", render: () => <ThesisActions onCopyLink={noop} txHref={TX} report={{ onReport: noop }} /> },
  { id: "thesis-actions-visitor", title: "A visitor: report goes through sign-in", frame: "both", render: () => <ThesisActions onCopyLink={noop} txHref={TX} report={{ signInHref: "/sign-in", onSignIn: noop }} /> },
  { id: "thesis-actions-own", title: "Your own thesis: delete takes two taps", frame: "both", render: () => <ThesisActions onCopyLink={noop} txHref={TX} onDelete={noop} /> },
  { id: "thesis-actions-no-tx", title: "No transaction, no words: copy link only", frame: "both", render: () => <ThesisActions onCopyLink={noop} /> },
];

export default examples;
