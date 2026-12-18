import type { KitExample } from "../../kit/catalog/example.ts";
import { CheckVerdict } from "./CheckVerdict.tsx";

const examples: KitExample[] = [
  { id: "check-verdict-clean", title: "Checks verdict beside Buy: clean", frame: "both", render: () =>
    <CheckVerdict verdict={{ state: "ok", word: "Clean", spoken: "Clean on top 10, largest holder, dev and possibly linked wallets" }} /> },
  { id: "check-verdict-mixed", title: "Checks verdict beside Buy: mixed (a graduated sale, no dev wallet)", frame: "both", render: () =>
    <CheckVerdict verdict={{ state: "watch", word: "Mixed", spoken: "Mixed on top 10, largest holder and possibly linked wallets", cause: "Top 10" }} /> },
  { id: "check-verdict-risky", title: "Checks verdict beside Buy: risky", frame: "both", render: () =>
    <CheckVerdict verdict={{ state: "risk", word: "Risky", spoken: "Risky on top 10 and largest holder", cause: "Top 10 +1" }} /> },
  { id: "check-verdict-waiting", title: "Checks still reading: the chip's room is held empty", frame: "both", render: () => <CheckVerdict verdict="pending" /> },
];

export default examples;
