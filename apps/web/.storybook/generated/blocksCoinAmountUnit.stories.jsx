import examples from "../../src/components/blast-ui/blocks/coin/AmountUnit.example.tsx";
export default { title: "Blocks/coin/AmountUnit", argTypes: {"example":{"control":"select","options":["amount-unit-brands","amount-unit-generated"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_amount_unit_brands = { name: "Known quotes: SUI and USDC logos", tags: ["blast-both"], globals: {}, args: {"example":"amount-unit-brands"}, parameters: {"exampleId":"amount-unit-brands","blastFrame":"both"}, render };
export const Story_amount_unit_generated = { name: "No logo: the coin's generated mark", tags: ["blast-both"], globals: {}, args: {"example":"amount-unit-generated"}, parameters: {"exampleId":"amount-unit-generated","blastFrame":"both"}, render };
