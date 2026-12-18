import examples from "../../src/components/blast-ui/kit/Glass.example.tsx";
export default { title: "Components/Glass", argTypes: {"example":{"control":"select","options":["glass-dock-phone","glass-thick","glass-thick-solid"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_glass_dock_phone = { name: "Thin dock, phone header", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"glass-dock-phone"}, parameters: {"exampleId":"glass-dock-phone","blastFrame":"phone"}, render };
export const Story_glass_thick = { name: "Thick layer", tags: ["blast-both"], globals: {}, args: {"example":"glass-thick"}, parameters: {"exampleId":"glass-thick","blastFrame":"both"}, render };
export const Story_glass_thick_solid = { name: "Thick layer, solid (over busy content)", tags: ["blast-both"], globals: {}, args: {"example":"glass-thick-solid"}, parameters: {"exampleId":"glass-thick-solid","blastFrame":"both"}, render };
