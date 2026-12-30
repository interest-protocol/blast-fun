import type { KitExample } from "../../../kit/catalog/example.ts";
import { FoldedBalances } from "./FoldedBalances.tsx";

const noop = () => {};

const examples: KitExample[] = [
  { id: "small-balances", title: "Coins worth less than 10 cents", frame: "both", render: () => <FoldedBalances count={6} open={false} toggle={noop} total="$0.17" /> },
  { id: "small-balances-open", title: "Open", frame: "both", render: () => <FoldedBalances count={6} open toggle={noop} total="$0.17" /> },
];

export default examples;
