import examples from "../../src/components/blast-ui/kit/KeyChip.example.tsx";
export default { title: "Components/KeyChip", argTypes: {"example":{"control":"select","options":["keychip-inline","keychip-on-action"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_keychip_inline = { name: "Hotkey, inline", tags: ["blast-desktop"], globals: {}, args: {"example":"keychip-inline"}, parameters: {"exampleId":"keychip-inline","blastFrame":"desktop"}, render };
export const Story_keychip_on_action = { name: "Hotkey on a pink action", tags: ["blast-desktop"], globals: {}, args: {"example":"keychip-on-action"}, parameters: {"exampleId":"keychip-on-action","blastFrame":"desktop"}, render };
