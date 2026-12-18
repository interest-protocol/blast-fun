import examples from "../../src/components/blast-ui/LiveFigureCue.example.tsx";
export default { title: "Components/LiveFigureCue", argTypes: {"example":{"control":"select","options":["live-figure-cue"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_live_figure_cue = { name: "Tap to advance the live price", tags: ["blast-both"], globals: {}, args: {"example":"live-figure-cue"}, parameters: {"exampleId":"live-figure-cue","blastFrame":"both"}, render };
