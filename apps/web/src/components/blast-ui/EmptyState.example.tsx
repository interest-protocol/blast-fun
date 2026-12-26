import type { KitExample } from "./kit/catalog/example.ts";
import { EmptyState } from "./EmptyState.tsx";
import { KitButton } from "./kit/KitButton.tsx";

const examples: KitExample[] = [
  { id: "empty-list", title: "List", frame: "both", render: () => (<EmptyState title="No coins found" listEmpty />) },
  { id: "empty-framed", title: "Framed", frame: "both", render: () => (<EmptyState title="No claims yet" framed />) },
  { id: "empty-compact", title: "Compact", frame: "both", render: () => (<EmptyState title="No activity yet" compact />) },
  { id: "empty-failure", title: "Failure", frame: "both", render: () => (<EmptyState title="Couldn’t load coins." role="alert" action={<KitButton size="sm">Try again</KitButton>} />) },
  { id: "empty-home-reload", title: "Home reload", frame: "both", render: () => (<EmptyState framed role="alert" title="Home couldn’t load" action={<KitButton size="sm">Reload</KitButton>} />) },
];

export default examples;
