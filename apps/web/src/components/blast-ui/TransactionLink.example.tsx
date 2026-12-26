import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TransactionButton } from "./TransactionLink.tsx";

const examples: KitExample[] = [
  { id: "transaction-button", title: "Beside the main action once a transaction lands", frame: "both", render: () => <div className="ws-go">
    <TransactionButton digest="9xQ1111111111111111111111111111111111111111" />
    <KitButton size="xl" variant="primary">Done</KitButton>
  </div> },
];

export default examples;
