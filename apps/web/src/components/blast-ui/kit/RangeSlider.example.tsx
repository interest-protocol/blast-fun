import type { KitExample } from "./catalog/example.ts";
import { RangeSlider } from "./RangeSlider.tsx";

const examples: KitExample[] = [
  {
    // The PnL replay's scrubber, part way through.
    id: "range-slider-replay",
    title: "Position in a video (40%)",
    frame: "both",
    height: 80,
    render: () => <RangeSlider aria-label="Position in the video" min={0} max={1000} value={400} readOnly />,
  },
];

export default examples;
