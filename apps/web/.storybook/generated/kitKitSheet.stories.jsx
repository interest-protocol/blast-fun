import examples from "../../src/components/blast-ui/kit/KitSheet.example.tsx";
export default { title: "Components/KitSheet", argTypes: {"example":{"control":"select","options":["sheet-deposit"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_sheet_deposit = { name: "Deposit sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"sheet-deposit"}, parameters: {"exampleId":"sheet-deposit","blastFrame":"phone"}, render };
