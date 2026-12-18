import examples from "../../src/components/blast-ui/Sheet.example.tsx";
export default { title: "Components/Sheet", argTypes: {"example":{"control":"select","options":["sheet-stack"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_sheet_stack = { name: "Open filters over a phone sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"sheet-stack"}, parameters: {"exampleId":"sheet-stack","blastFrame":"phone"}, render };
