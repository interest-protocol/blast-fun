import examples from "../../src/components/blast-ui/kit/LiveRollText.example.tsx";
export default { title: "Components/LiveRollText", argTypes: {"example":{"control":"select","options":["roll-figure","roll-price"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_roll_figure = { name: "Market cap", tags: ["blast-both"], globals: {}, args: {"example":"roll-figure"}, parameters: {"exampleId":"roll-figure","blastFrame":"both"}, render };
export const Story_roll_price = { name: "Tiny price", tags: ["blast-both"], globals: {}, args: {"example":"roll-price"}, parameters: {"exampleId":"roll-price","blastFrame":"both"}, render };
