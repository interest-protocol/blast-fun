"use client";

import { useMemo } from "react";
import { frameOf, layoutBubbles } from "./bubble-layout.ts";
import { Back, Bodies } from "./MapRing.tsx";
import { BubbleLabel, MapStage } from "./MapStage.tsx";
import { useMapShape } from "./MapWell.tsx";

const SHARES = [12, 7, 4, 2.5, 1.2, .6];

export function MapStageExample() {
  const { box, shape, wide } = useMapShape();
  const { frame, bubbles } = useMemo(() => layoutBubbles(SHARES.map(size => ({ id: String(size), size })), frameOf(shape)), [shape]);
  return <div ref={box}><MapStage frame={frame} shape={shape} wide={wide} label="Six wallets" drawn={bubbles} defs={<Bodies id="map-stage" />}>
    {[...bubbles.values()].map(({ id, x, y, r }) => <g key={id} transform={`translate(${x} ${y})`}>
      <Back r={r} /><circle r={r} fill="url(#map-stage-none)" /><BubbleLabel r={r} share={id + "%"} />
    </g>)}
  </MapStage></div>;
}
