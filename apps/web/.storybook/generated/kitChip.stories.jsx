import examples from "../../src/components/blast-ui/kit/Chip.example.tsx";
export default { title: "Components/Chip", argTypes: {"example":{"control":"select","options":["chip-scope-desktop","chip-sort-phone","chip-toggles"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_chip_scope_desktop = { name: "Chip group (coin scope)", tags: ["blast-desktop"], globals: {}, args: {"example":"chip-scope-desktop"}, parameters: {"exampleId":"chip-scope-desktop","blastFrame":"desktop"}, render };
export const Story_chip_sort_phone = { name: "Chip group that wraps (sort)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"chip-sort-phone"}, parameters: {"exampleId":"chip-sort-phone","blastFrame":"phone"}, render };
export const Story_chip_toggles = { name: "Toggle chips (lane filter)", tags: ["blast-desktop"], globals: {}, args: {"example":"chip-toggles"}, parameters: {"exampleId":"chip-toggles","blastFrame":"desktop"}, render };
