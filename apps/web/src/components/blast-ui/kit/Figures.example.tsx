import type { KitExample } from "./catalog/example.ts";
import { FigurePlaceholder, NoFigure } from "./Figures.tsx";

const examples: KitExample[] = [
  { id: "figure-pending", title: "Pending", frame: "both", render: () => (<FigurePlaceholder />) },
  { id: "figure-unavailable", title: "Unavailable", frame: "both", render: () => (<NoFigure text="New" note="No trades in this period." />) },
  { id: "figure-explain", title: "With explanation", frame: "both", render: () => (<NoFigure explain text="New" note="No trades in this period." />) },
];

export default examples;
