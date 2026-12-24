import type { KitExample } from "../../../kit/catalog/example.ts";
import { BalancesEye } from "./BalancesEye.tsx";

const examples: KitExample[] = [
  {
    id: "balances-eye",
    title: "Hides and shows every own amount",
    frame: "both",
    height: 64,
    render: () => <BalancesEye />,
  },
];

export default examples;
