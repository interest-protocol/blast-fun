import examples from "../../src/components/blast-ui/blocks/coin/PositionWell.example.tsx";
export default { title: "Blocks/coin/PositionWell", argTypes: {"example":{"control":"select","options":["position-well-compact"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_position_well_compact = { name: "Compact wells on a thesis: a call, a trade, a commit with no price yet", tags: ["blast-both"], globals: {}, args: {"example":"position-well-compact"}, parameters: {"exampleId":"position-well-compact","blastFrame":"both"}, render };
