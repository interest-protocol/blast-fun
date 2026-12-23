import { ShellExample } from "./AppShell.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "shell-home-guest", title: "Guest utilities with Home hotkeys", frame: "desktop", height: 760, render: () => <ShellExample home guest /> },
  { id: "shell-account", title: "Account and utilities away from Home", frame: "desktop", height: 760, render: () => <ShellExample /> },
  { id: "shell-more-current", title: "More holds Vesting and Airdrop, current on a tool page", frame: "desktop", height: 760, render: () => <ShellExample current="airdrop" /> },
];

export default examples;
