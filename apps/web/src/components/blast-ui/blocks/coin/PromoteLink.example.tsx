import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinNameLink, PromoteLink } from "./PromoteLink.tsx";

const examples: KitExample[] = [
  { id: "promote-link", title: "The way to the Promote card", frame: "both", render: () => <PromoteLink /> },
  { id: "promote-link-named", title: "Coin with a name: copy its link", frame: "both", render: () => <CoinNameLink name="x69" url="https://blast.fun/coin/x69" /> },
  { id: "promote-link-long", title: "Coin whose shortest name is the longest allowed", frame: "both", render: () => <CoinNameLink name="x69armyoftheuniverse" url="https://blast.fun/coin/x69armyoftheuniverse" /> },
];

export default examples;
