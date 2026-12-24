import type { KitExample } from "./kit/catalog/example.ts";
import { PageHeader } from "./PageHeader.tsx";
import { KitButton } from "./kit/KitButton.tsx";

const examples: KitExample[] = [
  { id: "page-title", title: "Title", frame: "both", render: () => (<PageHeader title="Portfolio" />) },
  { id: "page-actions", title: "With actions", frame: "both", render: () => (<PageHeader title="Launches" actions={<KitButton variant="primary">Launch</KitButton>} />) },
];

export default examples;
