import examples from "../../src/components/blast-ui/blocks/coin/CoinShareCard.example.tsx";
export default { title: "Blocks/coin/CoinShareCard", argTypes: {"example":{"control":"select","options":["coin-share-card","coin-share-card-quote","coin-share-card-graduated","coin-share-card-long","coin-share-open"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_share_card = { name: "Bonding coin", tags: ["blast-both"], globals: {}, args: {"example":"coin-share-card"}, parameters: {"exampleId":"coin-share-card","blastFrame":"both"}, render };
export const Story_coin_share_card_quote = { name: "Other quote coin with sell burn", tags: ["blast-both"], globals: {}, args: {"example":"coin-share-card-quote"}, parameters: {"exampleId":"coin-share-card-quote","blastFrame":"both"}, render };
export const Story_coin_share_card_graduated = { name: "Graduated coin", tags: ["blast-both"], globals: {}, args: {"example":"coin-share-card-graduated"}, parameters: {"exampleId":"coin-share-card-graduated","blastFrame":"both"}, render };
export const Story_coin_share_card_long = { name: "Long ticker and full line", tags: ["blast-both"], globals: {}, args: {"example":"coin-share-card-long"}, parameters: {"exampleId":"coin-share-card-long","blastFrame":"both"}, render };
export const Story_coin_share_open = { name: "Share button", tags: ["blast-both"], globals: {}, args: {"example":"coin-share-open"}, parameters: {"exampleId":"coin-share-open","blastFrame":"both"}, render };
