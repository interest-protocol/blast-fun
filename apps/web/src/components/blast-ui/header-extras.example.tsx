import { HeaderLeadExample } from "./header-extras.example.client.tsx";
import { ShellExample } from "./AppShell.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "header-extras-coin", title: "Coin back link in the header", frame: "desktop", height: 128, render: () => <HeaderLeadExample /> },
  { id: "header-extras-home", title: "Home keyboard shortcuts in the rail", frame: "desktop", height: 760, render: () => <ShellExample home /> },
];

export default examples;
