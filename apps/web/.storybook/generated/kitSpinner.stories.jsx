import examples from "../../src/components/blast-ui/kit/Spinner.example.tsx";
export default { title: "Components/Spinner", argTypes: {"example":{"control":"select","options":["spinner-default","spinner-thin","spinner-row","spinner-row-feed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_spinner_default = { name: "Ring", tags: ["blast-both"], globals: {}, args: {"example":"spinner-default"}, parameters: {"exampleId":"spinner-default","blastFrame":"both"}, render };
export const Story_spinner_thin = { name: "Ring inside a button (thin)", tags: ["blast-both"], globals: {}, args: {"example":"spinner-thin"}, parameters: {"exampleId":"spinner-thin","blastFrame":"both"}, render };
export const Story_spinner_row = { name: "Loading more, phone lane card", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"spinner-row"}, parameters: {"exampleId":"spinner-row","blastFrame":"phone"}, render };
export const Story_spinner_row_feed = { name: "Loading more posts, desktop feed", tags: ["blast-desktop"], globals: {}, args: {"example":"spinner-row-feed"}, parameters: {"exampleId":"spinner-row-feed","blastFrame":"desktop"}, render };
