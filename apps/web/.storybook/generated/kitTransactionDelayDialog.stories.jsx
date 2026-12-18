import examples from "../../src/components/blast-ui/kit/TransactionDelayDialog.example.tsx";
export default { title: "Components/TransactionDelayDialog", argTypes: {"example":{"control":"select","options":["transaction-delay"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_transaction_delay = { name: "Opt-in transaction delay", tags: ["blast-both"], globals: {}, args: {"example":"transaction-delay"}, parameters: {"exampleId":"transaction-delay","blastFrame":"both"}, render };
