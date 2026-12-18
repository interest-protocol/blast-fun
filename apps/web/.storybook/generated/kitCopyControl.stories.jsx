import examples from "../../src/components/blast-ui/kit/CopyControl.example.tsx";
export default { title: "Components/CopyControl", argTypes: {"example":{"control":"select","options":["copy-adjacent","copy-control-row","copy-control-button"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_copy_adjacent = { name: "Avatar and coin tile sizes", tags: ["blast-both"], globals: {}, args: {"example":"copy-adjacent"}, parameters: {"exampleId":"copy-adjacent","blastFrame":"both"}, render };
export const Story_copy_control_row = { name: "Idle, desktop rich row", tags: ["blast-desktop"], globals: {}, args: {"example":"copy-control-row"}, parameters: {"exampleId":"copy-control-row","blastFrame":"desktop"}, render };
export const Story_copy_control_button = { name: "Button, wallet deposit address", tags: ["blast-desktop"], globals: {}, args: {"example":"copy-control-button"}, parameters: {"exampleId":"copy-control-button","blastFrame":"desktop"}, render };
