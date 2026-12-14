import { AccountMenuFrame } from "./AccountMenu.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "blast-menu-docked", title: "Docked phone menu over the account trigger", frame: "phone", height: 844, render: () => <AccountMenuFrame /> },
  { id: "blast-menu-anchored", title: "Desktop menu leaves the page active", frame: "desktop", height: 520, render: () => <AccountMenuFrame /> },
];
export default examples;
