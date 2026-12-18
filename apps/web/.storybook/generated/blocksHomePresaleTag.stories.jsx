import examples from "../../src/components/blast-ui/blocks/home/PresaleTag.example.tsx";
export default { title: "Blocks/home/PresaleTag", argTypes: {"example":{"control":"select","options":["presale-tag","presale-lead","presale-raise-sui","presale-raise-usdc"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_presale_tag = { name: "Presale tag beside the ticker", tags: ["blast-both"], globals: {}, args: {"example":"presale-tag"}, parameters: {"exampleId":"presale-tag","blastFrame":"both"}, render };
export const Story_presale_lead = { name: "Presale pill leading the fill on the meta line", tags: ["blast-both"], globals: {}, args: {"example":"presale-lead"}, parameters: {"exampleId":"presale-lead","blastFrame":"both"}, render };
export const Story_presale_raise_sui = { name: "Raise in SUI", tags: ["blast-both"], globals: {}, args: {"example":"presale-raise-sui"}, parameters: {"exampleId":"presale-raise-sui","blastFrame":"both"}, render };
export const Story_presale_raise_usdc = { name: "Raise in USDC", tags: ["blast-both"], globals: {}, args: {"example":"presale-raise-usdc"}, parameters: {"exampleId":"presale-raise-usdc","blastFrame":"both"}, render };
