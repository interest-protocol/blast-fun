"use client";

import { useMemo, useRef } from "react";
import { zoomIdentity } from "d3-zoom";
import { BubbleMap } from "./BubbleMap.tsx";
import { placeHolders } from "./map-placing.ts";
import { evidenceFixture, LINKED_DEV, LINKED_NAMES, LINKED_UNITS } from "./linked-holders.example-data.ts";
import { SERIES } from "./map-series.ts";
import { useMapShape } from "./MapStage.tsx";
import { NO_FILTER, shownLinks } from "./map-view.ts";

const links = evidenceFixture();
const listed = shownLinks(links, NO_FILTER, LINKED_UNITS.decimals);
const series = new Map(links.clusters.map(({ id }, i) => [id, SERIES[i] ?? "rest"]));
const NOBODY: ReadonlySet<string> = new Set();
const nothing = () => undefined;

export function BubbleMapExample() {
  const { box, shape, wide } = useMapShape();
  const svg = useRef<SVGSVGElement>(null);
  const transform = useRef(zoomIdentity);
  const placed = useMemo(() => placeHolders(links, shape, null), [shape]);
  return <div ref={box}><BubbleMap svg={svg} wide={wide} transform={transform} links={links} units={LINKED_UNITS} placed={placed} series={series} names={LINKED_NAMES} dev={LINKED_DEV}
    listed={listed} filter={NO_FILTER} selected={null} joined={NOBODY} linked={NOBODY} onSelect={nothing} onBusy={nothing} /></div>;
}
