import examples from "../../src/components/blast-ui/kit/KitDialog.example.tsx";
export default { title: "Components/KitDialog", argTypes: {"example":{"control":"select","options":["dialog-swap","dialog-swap-back"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_dialog_swap = { name: "Swap dialog", tags: ["blast-desktop"], globals: {}, args: {"example":"dialog-swap"}, parameters: {"exampleId":"dialog-swap","blastFrame":"desktop"}, render };
export const Story_dialog_swap_back = { name: "Swap dialog, back", tags: ["blast-desktop"], globals: {}, args: {"example":"dialog-swap-back"}, parameters: {"exampleId":"dialog-swap-back","blastFrame":"desktop"}, render };
