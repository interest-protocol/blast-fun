import { NotFoundPanel } from "./NotFoundPanel.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "not-found-panel", title: "404: the one not-found page, on every route that can miss", frame: "both", height: 760, render: () => <NotFoundPanel /> },
];

export default examples;
