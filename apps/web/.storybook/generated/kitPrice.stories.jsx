import examples from "../../src/components/blast-ui/kit/Price.example.tsx";
export default { title: "Components/Price", argTypes: {"example":{"control":"select","options":["price-row-phone","price-row-desktop","price-range"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_price_row_phone = { name: "Phone rich row, five zeros", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"price-row-phone"}, parameters: {"exampleId":"price-row-phone","blastFrame":"phone"}, render };
export const Story_price_row_desktop = { name: "Desktop rich row, four zeros", tags: ["blast-desktop"], globals: {}, args: {"example":"price-row-desktop"}, parameters: {"exampleId":"price-row-desktop","blastFrame":"desktop"}, render };
export const Story_price_range = { name: "A dollar up, cents, no subscript, nine zeros", tags: ["blast-both"], globals: {}, args: {"example":"price-range"}, parameters: {"exampleId":"price-range","blastFrame":"both"}, render };
