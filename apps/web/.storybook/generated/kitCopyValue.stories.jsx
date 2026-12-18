import examples from "../../src/components/blast-ui/kit/CopyValue.example.tsx";
export default { title: "Components/CopyValue", argTypes: {"example":{"control":"select","options":["copy-value-balance","copy-value-address","copy-value-coin-type","copy-value-exact-units"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_copy_value_balance = { name: "Short balance: hover shows the exact value, a press copies it", tags: ["blast-both"], globals: {}, args: {"example":"copy-value-balance"}, parameters: {"exampleId":"copy-value-balance","blastFrame":"both"}, render };
export const Story_copy_value_address = { name: "Short address with a note", tags: ["blast-both"], globals: {}, args: {"example":"copy-value-address"}, parameters: {"exampleId":"copy-value-address","blastFrame":"both"}, render };
export const Story_copy_value_coin_type = { name: "Long coin type: the tip wraps it", tags: ["blast-both"], globals: {}, args: {"example":"copy-value-coin-type"}, parameters: {"exampleId":"copy-value-coin-type","blastFrame":"both"}, render };
export const Story_copy_value_exact_units = { name: "Shows a readable amount, copies the exact units", tags: ["blast-both"], globals: {}, args: {"example":"copy-value-exact-units"}, parameters: {"exampleId":"copy-value-exact-units","blastFrame":"both"}, render };
