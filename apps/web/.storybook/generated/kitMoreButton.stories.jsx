import examples from "../../src/components/blast-ui/kit/MoreButton.example.tsx";
export default { title: "Components/MoreButton", argTypes: {"example":{"control":"select","options":["more-button","more-button-busy"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_more_button = { name: "More, under a list", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"more-button"}, parameters: {"exampleId":"more-button","blastFrame":"phone"}, render };
export const Story_more_button_busy = { name: "More, loading the next rows", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"more-button-busy"}, parameters: {"exampleId":"more-button-busy","blastFrame":"phone"}, render };
