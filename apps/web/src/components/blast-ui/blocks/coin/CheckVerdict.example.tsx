import type { KitExample } from "../../kit/catalog/example.ts";
import { CheckVerdict } from "./CheckVerdict.tsx";

const examples: KitExample[] = [
  { id: "check-verdict-clean", title: "Checks verdict beside Buy: clean", frame: "both", render: () =>
    <CheckVerdict state="ok" word="Clean" spoken="Clean on top 10, largest wallet and dev" /> },
  { id: "check-verdict-mixed", title: "Checks verdict beside Buy: mixed (a graduated sale, no dev wallet)", frame: "both", render: () =>
    <CheckVerdict state="watch" word="Mixed" spoken="Mixed on top 10 and largest wallet" /> },
  { id: "check-verdict-risky", title: "Checks verdict beside Buy: risky", frame: "both", render: () =>
    <CheckVerdict state="risk" word="Risky" spoken="Risky on top 10, largest wallet, dev and possibly linked wallets" /> },
];

export default examples;
