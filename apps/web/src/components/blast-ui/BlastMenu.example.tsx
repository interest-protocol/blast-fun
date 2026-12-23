import { BlastMenuFrame } from "./BlastMenu.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "blast-menu-docked", title: "Docked phone menu over its trigger", frame: "phone", height: 844, render: () => <BlastMenuFrame /> },
  { id: "blast-menu-anchored", title: "Desktop menu leaves the page active", frame: "desktop", height: 520, render: () => <BlastMenuFrame /> },
];
export default examples;
