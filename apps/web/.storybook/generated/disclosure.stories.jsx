import examples from "../../src/components/blast-ui/Disclosure.example.tsx";
export default { title: "Components/Disclosure", argTypes: {"example":{"control":"select","options":["disclosure-summary","disclosure-mounted","disclosure-quiet"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_disclosure_summary = { name: "Load on open", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-summary"}, parameters: {"exampleId":"disclosure-summary","blastFrame":"both"}, render };
export const Story_disclosure_mounted = { name: "Keep content mounted", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-mounted"}, parameters: {"exampleId":"disclosure-mounted","blastFrame":"both"}, render };
export const Story_disclosure_quiet = { name: "Secondary facts in a card", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-quiet"}, parameters: {"exampleId":"disclosure-quiet","blastFrame":"both"}, render };
