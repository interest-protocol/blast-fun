import examples from "../../src/components/blast-ui/blocks/coin/CoinQuote.example.tsx";
export default { title: "Blocks/coin/CoinQuote", argTypes: {"example":{"control":"select","options":["coin-quote-waiting","coin-quote-buy","coin-quote-sell"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_quote_waiting = { name: "Finding a price", tags: ["blast-both"], globals: {}, args: {"example":"coin-quote-waiting"}, parameters: {"exampleId":"coin-quote-waiting","blastFrame":"both"}, render };
export const Story_coin_quote_buy = { name: "Sponsored buy", tags: ["blast-both"], globals: {}, args: {"example":"coin-quote-buy"}, parameters: {"exampleId":"coin-quote-buy","blastFrame":"both"}, render };
export const Story_coin_quote_sell = { name: "Sell with wallet fees", tags: ["blast-both"], globals: {}, args: {"example":"coin-quote-sell"}, parameters: {"exampleId":"coin-quote-sell","blastFrame":"both"}, render };
