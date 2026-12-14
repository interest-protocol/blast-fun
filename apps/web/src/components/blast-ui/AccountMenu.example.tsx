import { AccountMenuFrame } from "./AccountMenu.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "account-menu", title: "Open", frame: "both", height: 520, render: () => <AccountMenuFrame /> },
  { id: "account-menu-closed", title: "Closed", frame: "both", height: 520, render: () => <AccountMenuFrame closed /> },
  { id: "account-menu-long", title: "Long display name", frame: "both", height: 520, render: () => <AccountMenuFrame longName /> },
  { id: "account-menu-switching", title: "Switching wallets", frame: "both", height: 520, render: () => <AccountMenuFrame switching /> },
  { id: "account-menu-guest", title: "Signed out with sound controls", frame: "both", height: 520, render: () => <AccountMenuFrame guest /> },
  { id: "account-menu-phone", title: "Phone sheet", frame: "phone", height: 844, render: () => <AccountMenuFrame /> },
];

export default examples;
