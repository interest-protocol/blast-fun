import type { KitExample } from "./catalog/example.ts";
import { RangeSlider } from "./RangeSlider.tsx";

const examples: KitExample[] = [
  {
    // The PnL replay's scrubber, part way through.
    id: "range-slider-replay",
    title: "Replay position (40%)",
    frame: "both",
    height: 80,
    render: () => <RangeSlider aria-label="Replay position" min={0} max={1000} value={400} readOnly />,
  },
];

export default examples;
