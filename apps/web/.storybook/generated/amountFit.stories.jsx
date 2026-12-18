import examples from "../../src/components/blast-ui/AmountFit.example.tsx";
export default { title: "Components/AmountFit", argTypes: {"example":{"control":"select","options":["amount-normal","amount-large"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_amount_normal = { name: "Normal", tags: ["blast-both"], globals: {}, args: {"example":"amount-normal"}, parameters: {"exampleId":"amount-normal","blastFrame":"both"}, render };
export const Story_amount_large = { name: "Large", tags: ["blast-both"], globals: {}, args: {"example":"amount-large"}, parameters: {"exampleId":"amount-large","blastFrame":"both"}, render };
