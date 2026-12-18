import examples from "../../src/components/blast-ui/blocks/profile/RecordGroup.example.tsx";
export default { title: "Blocks/profile/RecordGroup", argTypes: {"example":{"control":"select","options":["record-presales","record-presale-result"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_record_presales = { name: "Presales in progress", tags: ["blast-both"], globals: {}, args: {"example":"record-presales"}, parameters: {"exampleId":"record-presales","blastFrame":"both"}, render };
export const Story_record_presale_result = { name: "Trading return", tags: ["blast-both"], globals: {}, args: {"example":"record-presale-result"}, parameters: {"exampleId":"record-presale-result","blastFrame":"both"}, render };
