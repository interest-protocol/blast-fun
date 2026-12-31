import type { KitExample } from "../../../kit/catalog/example.ts";
import { ColumnPartsExample } from "./ColumnParts.example.client.tsx";

const examples: KitExample[] = [
  { id: "column-parts", title: "What a column's rows show, behind its sliders", frame: "desktop", height: 420, render: () => <ColumnPartsExample column="movers" /> },
  { id: "column-parts-positions", title: "Positions: worth and gain in place of the market cap and the change", frame: "desktop", height: 420, render: () => <ColumnPartsExample column="positions" /> },
];

export default examples;
