import examples from "../../src/components/blast-ui/blocks/coin/TraderResults.example.tsx";
export default { title: "Blocks/coin/TraderResults", argTypes: {"example":{"control":"select","options":["coin-traders-exit","coin-traders-hidden","coin-traders-retry","coin-buyers-missing","coin-buyers"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_traders_exit = { name: "Full exit", tags: ["blast-both"], globals: {}, args: {"example":"coin-traders-exit"}, parameters: {"exampleId":"coin-traders-exit","blastFrame":"both"}, render };
export const Story_coin_traders_hidden = { name: "Hidden amounts", tags: ["blast-both"], globals: {}, args: {"example":"coin-traders-hidden"}, parameters: {"exampleId":"coin-traders-hidden","blastFrame":"both"}, render };
export const Story_coin_traders_retry = { name: "Recover and show empty ranking", tags: ["blast-both"], globals: {}, args: {"example":"coin-traders-retry"}, parameters: {"exampleId":"coin-traders-retry","blastFrame":"both"}, render };
export const Story_coin_buyers_missing = { name: "Unavailable buyer share", tags: ["blast-both"], globals: {}, args: {"example":"coin-buyers-missing"}, parameters: {"exampleId":"coin-buyers-missing","blastFrame":"both"}, render };
export const Story_coin_buyers = { name: "New to Blast", tags: ["blast-both"], globals: {}, args: {"example":"coin-buyers"}, parameters: {"exampleId":"coin-buyers","blastFrame":"both"}, render };
