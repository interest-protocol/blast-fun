import { AccountMenuFrame } from "./AccountMenuFrame.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "account-menu", title: "Account menu: press the avatar (a phone docks it over a dimmed page)", frame: "both", height: 844, render: () => <AccountMenuFrame /> },
];

export default examples;
