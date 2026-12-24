import type { KitExample } from "../../kit/catalog/example.ts";
import { ExampleWallets } from "./ProfileWallets.example.client.tsx";

const examples: KitExample[] = [
  { id: "profile-wallets-one", title: "One wallet: an address to copy", frame: "both", render: () => <ExampleWallets count={1} /> },
  { id: "profile-wallets-two", title: "Two wallets", frame: "both", render: () => <ExampleWallets count={2} /> },
  { id: "profile-wallets-many", title: "Many wallets: the rest in a searchable list", frame: "both", height: 320, render: () => <ExampleWallets count={41} /> },
  { id: "profile-wallets-pending", title: "Results still loading", frame: "both", render: () => <ExampleWallets count={3} pending /> },
];

export default examples;
