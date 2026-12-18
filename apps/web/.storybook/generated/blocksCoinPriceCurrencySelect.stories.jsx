import examples from "../../src/components/blast-ui/blocks/coin/PriceCurrencySelect.example.tsx";
export default { title: "Blocks/coin/PriceCurrencySelect", argTypes: {"example":{"control":"select","options":["coin-currency","coin-no-rate"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_currency = { name: "Price in USD or SUI", tags: ["blast-both"], globals: {}, args: {"example":"coin-currency"}, parameters: {"exampleId":"coin-currency","blastFrame":"both"}, render };
export const Story_coin_no_rate = { name: "USD unavailable", tags: ["blast-both"], globals: {}, args: {"example":"coin-no-rate"}, parameters: {"exampleId":"coin-no-rate","blastFrame":"both"}, render };
