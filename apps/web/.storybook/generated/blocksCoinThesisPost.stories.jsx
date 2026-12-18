import examples from "../../src/components/blast-ui/blocks/coin/ThesisPost.example.tsx";
export default { title: "Blocks/coin/ThesisPost", argTypes: {"example":{"control":"select","options":["thesis-feed","thesis-launch","thesis-edges","position-well"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_thesis_feed = { name: "Holder theses: gain, loss, no figures", tags: ["blast-both"], globals: {}, args: {"example":"thesis-feed"}, parameters: {"exampleId":"thesis-feed","blastFrame":"both"}, render };
export const Story_thesis_launch = { name: "Launch theses: stance, creator, checked wallet", tags: ["blast-both"], globals: {}, args: {"example":"thesis-launch"}, parameters: {"exampleId":"thesis-launch","blastFrame":"both"}, render };
export const Story_thesis_edges = { name: "Edges: long name, unbroken text, links, three figures, no time", tags: ["blast-both"], globals: {}, args: {"example":"thesis-edges"}, parameters: {"exampleId":"thesis-edges","blastFrame":"both"}, render };
export const Story_position_well = { name: "Wells: a holding, a coin link with a footer, compact figures", tags: ["blast-both"], globals: {}, args: {"example":"position-well"}, parameters: {"exampleId":"position-well","blastFrame":"both"}, render };
