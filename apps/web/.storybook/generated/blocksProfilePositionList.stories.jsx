import examples from "../../src/components/blast-ui/blocks/profile/PositionList.example.tsx";
export default { title: "Blocks/profile/PositionList", argTypes: {"example":{"control":"select","options":["positions-search","positions-owner","positions-empty"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_positions_search = { name: "Search and small holdings", tags: ["blast-both"], globals: {}, args: {"example":"positions-search"}, parameters: {"exampleId":"positions-search","blastFrame":"both"}, render };
export const Story_positions_owner = { name: "Your rows: press one to open the position", tags: ["blast-both"], globals: {}, args: {"example":"positions-owner"}, parameters: {"exampleId":"positions-owner","blastFrame":"both"}, render };
export const Story_positions_empty = { name: "No holdings", tags: ["blast-both"], globals: {}, args: {"example":"positions-empty"}, parameters: {"exampleId":"positions-empty","blastFrame":"both"}, render };
