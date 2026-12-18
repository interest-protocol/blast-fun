import examples from "../../src/components/blast-ui/blocks/coin/CoinDetailTabs.example.tsx";
export default { title: "Blocks/coin/CoinDetailTabs", argTypes: {"example":{"control":"select","options":["coin-supply-tabs","coin-presale-tabs"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_supply_tabs = { name: "Graduated coin", tags: ["blast-both"], globals: {}, args: {"example":"coin-supply-tabs"}, parameters: {"exampleId":"coin-supply-tabs","blastFrame":"both"}, render };
export const Story_coin_presale_tabs = { name: "Graduated presale with buyer allocation", tags: ["blast-both"], globals: {}, args: {"example":"coin-presale-tabs"}, parameters: {"exampleId":"coin-presale-tabs","blastFrame":"both"}, render };
