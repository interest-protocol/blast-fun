import examples from "../../src/components/blast-ui/BlastMenu.example.tsx";
export default { title: "Components/BlastMenu", argTypes: {"example":{"control":"select","options":["blast-menu-docked","blast-menu-anchored"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_blast_menu_docked = { name: "Docked phone menu over the account trigger", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"blast-menu-docked"}, parameters: {"exampleId":"blast-menu-docked","blastFrame":"phone"}, render };
export const Story_blast_menu_anchored = { name: "Desktop menu leaves the page active", tags: ["blast-desktop"], globals: {}, args: {"example":"blast-menu-anchored"}, parameters: {"exampleId":"blast-menu-anchored","blastFrame":"desktop"}, render };
