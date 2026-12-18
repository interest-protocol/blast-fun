import examples from "../../src/components/blast-ui/kit/KitPopover.example.tsx";
export default { title: "Components/KitPopover", argTypes: {"example":{"control":"select","options":["popover-panel","popover-beside","popover-note","menu-account"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_popover_panel = { name: "Anchored controls", tags: ["blast-desktop"], globals: {}, args: {"example":"popover-panel"}, parameters: {"exampleId":"popover-panel","blastFrame":"desktop"}, render };
export const Story_popover_beside = { name: "Controls beside the trigger", tags: ["blast-desktop"], globals: {}, args: {"example":"popover-beside"}, parameters: {"exampleId":"popover-beside","blastFrame":"desktop"}, render };
export const Story_popover_note = { name: "Value explanation", tags: ["blast-both"], globals: {}, args: {"example":"popover-note"}, parameters: {"exampleId":"popover-note","blastFrame":"both"}, render };
export const Story_menu_account = { name: "Account menu", tags: ["blast-desktop"], globals: {}, args: {"example":"menu-account"}, parameters: {"exampleId":"menu-account","blastFrame":"desktop"}, render };
