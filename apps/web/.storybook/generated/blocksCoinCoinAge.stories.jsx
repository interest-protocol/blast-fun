import examples from "../../src/components/blast-ui/blocks/coin/CoinAge.example.tsx";
export default { title: "Blocks/coin/CoinAge", argTypes: {"example":{"control":"select","options":["coin-age-days","coin-age-fresh","coin-age-pending"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_age_days = { name: "Launched days ago", tags: ["blast-both"], globals: {}, args: {"example":"coin-age-days"}, parameters: {"exampleId":"coin-age-days","blastFrame":"both"}, render };
export const Story_coin_age_fresh = { name: "Launched just now", tags: ["blast-both"], globals: {}, args: {"example":"coin-age-fresh"}, parameters: {"exampleId":"coin-age-fresh","blastFrame":"both"}, render };
export const Story_coin_age_pending = { name: "Before the clock starts", tags: ["blast-both"], globals: {}, args: {"example":"coin-age-pending"}, parameters: {"exampleId":"coin-age-pending","blastFrame":"both"}, render };
