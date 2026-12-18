import examples from "../../src/components/blast-ui/blocks/vesting/CreationSummary.example.tsx";
export default { title: "Blocks/vesting/CreationSummary", argTypes: {"example":{"control":"select","options":["vesting-creation-summary"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_creation_summary = { name: "Scheduled releases", tags: ["blast-both"], globals: {}, args: {"example":"vesting-creation-summary"}, parameters: {"exampleId":"vesting-creation-summary","blastFrame":"both"}, render };
