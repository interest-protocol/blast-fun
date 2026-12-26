import type { KitExample } from "../../kit/catalog/example.ts";
import { Back, Bodies, Gloss, Glow, Ring, RingKey, RingMark } from "./MapRing.tsx";
import { SERIES, seriesTone } from "./map-series.ts";

/** Nothing sold, two thirds left, all sold, sales unknown. */
const KEPT = [100, 65, 0, null] as const;

const examples: KitExample[] = [
  { id: "map-ring-sold", title: "Map rings: nothing sold, a third sold, all sold, unknown", frame: "both", render: () => <svg viewBox="0 0 88 22" role="img" aria-label="Four rings">
    <defs><Bodies id="map-ring" /></defs>
    {SERIES.map((name, i) => <g key={name} className={seriesTone} data-series={name}><Glow x={11 + i * 22} y={11} r={7} fill={`map-ring-${name}`} /><Back cx={11 + i * 22} cy={11} r={7} /><circle cx={11 + i * 22} cy={11} r={7} fill={`url(#map-ring-${name})`} /><Ring x={11 + i * 22} y={11} r={7} kept={KEPT[i]} />{i === 0 && <Gloss x={11 + i * 22} y={11} r={7} />}</g>)}
  </svg> },
  { id: "map-ring-marks", title: "Map ring marks beside a group's name, and the key", frame: "both", render: () => <>{[...SERIES, "rest"].map(name => <RingMark key={name} series={name} />)}<RingKey /></> },
];
export default examples;
