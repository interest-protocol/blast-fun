import examples from "../../src/components/blast-ui/kit/Delta.example.tsx";
export default { title: "Components/Delta", argTypes: {"example":{"control":"select","options":["delta-row-phone","delta-row-desktop","delta-states"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_delta_row_phone = { name: "Up, phone rich row (digits)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"delta-row-phone"}, parameters: {"exampleId":"delta-row-phone","blastFrame":"phone"}, render };
export const Story_delta_row_desktop = { name: "Down, desktop rich row (flash ready)", tags: ["blast-desktop"], globals: {}, args: {"example":"delta-row-desktop"}, parameters: {"exampleId":"delta-row-desktop","blastFrame":"desktop"}, render };
export const Story_delta_states = { name: "Flat, too young, spoken, money, an update rolling in", tags: ["blast-both"], globals: {}, args: {"example":"delta-states"}, parameters: {"exampleId":"delta-states","blastFrame":"both"}, render };
