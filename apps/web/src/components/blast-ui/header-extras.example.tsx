import { ShellExample } from "./AppShell.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "header-extras-home", title: "Home keyboard shortcuts in the rail", frame: "desktop", height: 760, render: () => <ShellExample home /> },
];

export default examples;
