import examples from "../../src/components/blast-ui/kit/PasteChip.example.tsx";
export default { title: "Components/PasteChip", argTypes: {"example":{"control":"select","options":["paste-chip-address","paste-chip-filled","paste-chip-search"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_paste_chip_address = { name: "Empty address field", tags: ["blast-both"], globals: {}, args: {"example":"paste-chip-address"}, parameters: {"exampleId":"paste-chip-address","blastFrame":"both"}, render };
export const Story_paste_chip_filled = { name: "Filled address field", tags: ["blast-both"], globals: {}, args: {"example":"paste-chip-filled"}, parameters: {"exampleId":"paste-chip-filled","blastFrame":"both"}, render };
export const Story_paste_chip_search = { name: "Empty search field", tags: ["blast-both"], globals: {}, args: {"example":"paste-chip-search"}, parameters: {"exampleId":"paste-chip-search","blastFrame":"both"}, render };
