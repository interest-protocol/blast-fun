import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Disclosure } from "./Disclosure.tsx";
import { DisclosureSummary } from "./kit/DisclosureButton.tsx";

const examples: KitExample[] = [
  { id: "disclosure-summary", title: "Load on open", frame: "both", render: () => <Disclosure title="Token details" size="lg">The creator can update the cover and links.</Disclosure> },
  { id: "disclosure-mounted", title: "Keep content mounted", frame: "both", render: () => <Disclosure title="Fee breakdown" keepMounted>Fees are split between the creator and the protocol.</Disclosure> },
  { id: "disclosure-flush", title: "Flush with the card's rows", frame: "both", render: () => <Disclosure flush keepMounted title="All transactions · 3" size="md">Transaction 1 · 500 wallets</Disclosure> },
  { id: "disclosure-quiet", title: "Secondary facts in a card", frame: "both", render: () => <Disclosure title="How payouts work" size="md">Paid to holders once a day.</Disclosure> },
  { id: "disclosure-value", title: "A fact and what is behind it", frame: "both", render: () => <Disclosure flush title="Where coins and money go" value="1B WTF">Half goes to buyers.</Disclosure> },
  { id: "disclosure-inline", title: "Quiet line among text", frame: "both", render: () => <details open><DisclosureSummary inline>22 Dec, 10:00 UTC · Fees &amp; details</DisclosureSummary><p>Fees $1.20</p></details> },
];

export default examples;
