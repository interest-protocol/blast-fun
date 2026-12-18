import examples from "../../src/components/blast-ui/blocks/profile/ClaimsLoadError.example.tsx";
export default { title: "Blocks/profile/ClaimsLoadError", argTypes: {"example":{"control":"select","options":["claims-read-error","claims-read-compact"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_claims_read_error = { name: "Claims not available", tags: ["blast-both"], globals: {}, args: {"example":"claims-read-error"}, parameters: {"exampleId":"claims-read-error","blastFrame":"both"}, render };
export const Story_claims_read_compact = { name: "Inline reward error", tags: ["blast-both"], globals: {}, args: {"example":"claims-read-compact"}, parameters: {"exampleId":"claims-read-compact","blastFrame":"both"}, render };
