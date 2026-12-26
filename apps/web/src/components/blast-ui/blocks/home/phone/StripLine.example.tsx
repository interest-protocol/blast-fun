import type { KitExample } from "../../../kit/catalog/example.ts";
import { StripLine } from "./StripLine.tsx";

const examples: KitExample[] = [
  {
    id: "strip-line",
    title: "Strip message, a short symbol and one that takes the smaller text",
    frame: "phone",
    height: 104,
    render: () => (
      <div>
        {["STONE", "GIGACHADSUPERCYCLE2026EDITIONMAX"].map((symbol) => (
          <div className="tk-hit" key={symbol}><span className="tk"><StripLine after={<span>bonded</span>} coin={{ symbol, logo: null }} end={<b className="num">37.5 SUI</b>} roll={null} /></span></div>
        ))}
      </div>
    ),
  },
];

export default examples;
