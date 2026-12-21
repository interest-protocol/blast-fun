import { RecordGroup } from "./RecordGroup.tsx";
import { presale } from "./example-presale.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "record-presales", title: "Presales in progress", frame: "both", render: () => <RecordGroup title="In right now" detail="Backed" rows={[{ presale, sub: "62% filled · 2d left", right: { top: "$25", tone: null }, status: null }]} /> },
  { id: "record-presale-result", title: "Trading return", frame: "both", render: () => <RecordGroup title="Backed together" detail="Result" rows={[{ presale: { ...presale, status: "trading" }, sub: "100% filled", right: { tone: "up", top: "+18%", bottom: "Since launch" }, status: null }]} /> },
];

export default examples;
