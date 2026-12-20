import type { KitExample } from "../../kit/catalog/example.ts";
import { RowSignals } from "./RowSignals.tsx";
import { GRADUATED_LANE } from "./desktop/example-coins.ts";

const examples: KitExample[] = [
  { id: "home-signals", title: "Chart and trades", frame: "desktop", height: 72,
    render: () => <RowSignals coin={GRADUATED_LANE[0]} /> },
];
export default examples;
