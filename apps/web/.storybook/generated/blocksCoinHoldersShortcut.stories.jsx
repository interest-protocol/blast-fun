import examples from "../../src/components/blast-ui/blocks/coin/HoldersShortcut.example.tsx";
export default { title: "Blocks/coin/HoldersShortcut", argTypes: {"example":{"control":"select","options":["holders-shortcut","holders-shortcut-header"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_holders_shortcut = { name: "Holder count that opens the Holders tab", tags: ["blast-both"], globals: {}, args: {"example":"holders-shortcut"}, parameters: {"exampleId":"holders-shortcut","blastFrame":"both"}, render };
export const Story_holders_shortcut_header = { name: "In the coin header's facts", tags: ["blast-both"], globals: {}, args: {"example":"holders-shortcut-header"}, parameters: {"exampleId":"holders-shortcut-header","blastFrame":"both"}, render };
