import examples from "../../src/components/blast-ui/blocks/coin/CoinPosition.example.tsx";
export default { title: "Blocks/coin/CoinPosition", argTypes: {"example":{"control":"select","options":["coin-held","coin-loss","coin-with-orders","coin-untracked"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_held = { name: "Open gain", tags: ["blast-both"], globals: {}, args: {"example":"coin-held"}, parameters: {"exampleId":"coin-held","blastFrame":"both"}, render };
export const Story_coin_loss = { name: "Open loss", tags: ["blast-both"], globals: {}, args: {"example":"coin-loss"}, parameters: {"exampleId":"coin-loss","blastFrame":"both"}, render };
export const Story_coin_with_orders = { name: "Position with open orders", tags: ["blast-both"], globals: {}, args: {"example":"coin-with-orders"}, parameters: {"exampleId":"coin-with-orders","blastFrame":"both"}, render };
export const Story_coin_untracked = { name: "Unknown cost basis", tags: ["blast-both"], globals: {}, args: {"example":"coin-untracked"}, parameters: {"exampleId":"coin-untracked","blastFrame":"both"}, render };
