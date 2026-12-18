import examples from "../../src/components/blast-ui/blocks/coin/CoinHistoryEmpty.example.tsx";
export default { title: "Blocks/coin/CoinHistoryEmpty", argTypes: {"example":{"control":"select","options":["coin-empty-history","coin-opening-history"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_empty_history = { name: "No chart history", tags: ["blast-both"], globals: {}, args: {"example":"coin-empty-history"}, parameters: {"exampleId":"coin-empty-history","blastFrame":"both"}, render };
export const Story_coin_opening_history = { name: "Before the first trade", tags: ["blast-both"], globals: {}, args: {"example":"coin-opening-history"}, parameters: {"exampleId":"coin-opening-history","blastFrame":"both"}, render };
