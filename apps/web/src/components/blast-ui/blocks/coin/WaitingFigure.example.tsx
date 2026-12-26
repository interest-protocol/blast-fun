import type { KitExample } from "../../kit/catalog/example.ts";
import { MissingFigure, WaitingFigure } from "./WaitingFigure.tsx";

const examples: KitExample[] = [
  {
    id: "waiting-figure", title: "On its way: a skeleton, then a dash in the same space after 15 seconds", frame: "both",
    render: () => <WaitingFigure sample="00.0K" />,
  },
  {
    id: "missing-figure", title: "No figure: a dash at once", frame: "both",
    render: () => <MissingFigure />,
  },
];

export default examples;
