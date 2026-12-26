import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LinksExample } from "./CoinLinksForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-links", title: "Creator editing links", frame: "both", render: () => <LinksExample /> },
  { id: "coin-links-invalid", title: "A link that isn't an address", frame: "both", render: () => <LinksExample site="joey" /> },
  { id: "coin-links-saving", title: "Saving", frame: "both", render: () => <LinksExample saving /> },
  { id: "coin-links-refused", title: "Server refused", frame: "both", render: () => <LinksExample message="Only the coin's creator can edit its links." /> },
];

export default examples;
