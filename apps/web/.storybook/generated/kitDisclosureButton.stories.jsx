import examples from "../../src/components/blast-ui/kit/DisclosureButton.example.tsx";
export default { title: "Components/DisclosureButton", argTypes: {"example":{"control":"select","options":["disclosure-row","disclosure-expanded","disclosure-collapsed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_disclosure_row = { name: "Clickable row", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-row"}, parameters: {"exampleId":"disclosure-row","blastFrame":"both"}, render };
export const Story_disclosure_expanded = { name: "Expanded", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-expanded"}, parameters: {"exampleId":"disclosure-expanded","blastFrame":"both"}, render };
export const Story_disclosure_collapsed = { name: "Collapsed", tags: ["blast-both"], globals: {}, args: {"example":"disclosure-collapsed"}, parameters: {"exampleId":"disclosure-collapsed","blastFrame":"both"}, render };
