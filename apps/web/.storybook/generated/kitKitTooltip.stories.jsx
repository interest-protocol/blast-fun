import examples from "../../src/components/blast-ui/kit/KitTooltip.example.tsx";
export default { title: "Components/KitTooltip", argTypes: {"example":{"control":"select","options":["tooltip-swap","tooltip-home"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_tooltip_swap = { name: "Rail tip with hotkey", tags: ["blast-desktop"], globals: {}, args: {"example":"tooltip-swap"}, parameters: {"exampleId":"tooltip-swap","blastFrame":"desktop"}, render };
export const Story_tooltip_home = { name: "Rail tip", tags: ["blast-desktop"], globals: {}, args: {"example":"tooltip-home"}, parameters: {"exampleId":"tooltip-home","blastFrame":"desktop"}, render };
