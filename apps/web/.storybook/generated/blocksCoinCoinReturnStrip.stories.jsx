import examples from "../../src/components/blast-ui/blocks/coin/CoinReturnStrip.example.tsx";
export default { title: "Blocks/coin/CoinReturnStrip", argTypes: {"example":{"control":"select","options":["coin-returns","coin-sparse"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_returns = { name: "Weekly and launch returns", tags: ["blast-both"], globals: {}, args: {"example":"coin-returns"}, parameters: {"exampleId":"coin-returns","blastFrame":"both"}, render };
export const Story_coin_sparse = { name: "Missing history", tags: ["blast-both"], globals: {}, args: {"example":"coin-sparse"}, parameters: {"exampleId":"coin-sparse","blastFrame":"both"}, render };
