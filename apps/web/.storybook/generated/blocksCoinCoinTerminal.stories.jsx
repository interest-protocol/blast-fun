import examples from "../../src/components/blast-ui/blocks/coin/CoinTerminal.example.tsx";
export default { title: "Blocks/coin/CoinTerminal", argTypes: {"example":{"control":"select","options":["coin-price-chart","coin-terminal"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_price_chart = { name: "Price history pending", tags: ["blast-both"], globals: {}, args: {"example":"coin-price-chart"}, parameters: {"exampleId":"coin-price-chart","blastFrame":"both"}, render };
export const Story_coin_terminal = { name: "Listed coin with responsive trade ticket", tags: ["blast-both"], globals: {}, args: {"example":"coin-terminal"}, parameters: {"exampleId":"coin-terminal","blastFrame":"both"}, render };
