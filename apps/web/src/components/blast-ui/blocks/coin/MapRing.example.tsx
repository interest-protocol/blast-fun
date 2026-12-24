import type { KitExample } from "../../kit/catalog/example.ts";
import { Ring, RingGlows, RingKey, RingMark } from "./MapRing.tsx";
import { SERIES, seriesTone } from "./map-series.ts";

/** Nothing sold, two thirds left, all sold, sales unknown. */
const KEPT = [100, 65, 0, null] as const;

const examples: KitExample[] = [
  { id: "map-ring-sold", title: "Map rings: nothing sold, a third sold, all sold, unknown", frame: "both", render: () => <svg viewBox="0 0 88 22" role="img" aria-label="Four rings">
    <RingGlows id="map-ring" tones={SERIES.map(name => [name, seriesTone])} />
    {SERIES.map((name, i) => <g key={name} className={seriesTone} data-series={name}><Ring x={11 + i * 22} y={11} r={7} kept={KEPT[i]} glow={"map-ring-" + name} /></g>)}
  </svg> },
  { id: "map-ring-marks", title: "Map ring marks beside a group's name, and the key", frame: "both", render: () => <>{[...SERIES, "rest"].map(name => <RingMark key={name} series={name} />)}<RingKey /></> },
];
export default examples;
