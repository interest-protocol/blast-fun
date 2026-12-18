import examples from "../../src/components/blast-ui/kit/RangeSlider.example.tsx";
export default { title: "Components/RangeSlider", argTypes: {"example":{"control":"select","options":["range-slider-replay"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_range_slider_replay = { name: "Replay position (40%)", tags: ["blast-both"], globals: {}, args: {"example":"range-slider-replay"}, parameters: {"exampleId":"range-slider-replay","blastFrame":"both"}, render };
