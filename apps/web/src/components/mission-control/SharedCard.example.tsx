import { SharedCard } from "./SharedCard.tsx";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "shared-card", title: "A crew card someone shared, while its picture is drawn", frame: "both", height: 760, render: () => <SharedCard alt="Season Zero card for @kai" callsign="kai" src="/missing-card.png" /> },
];

export default examples;
