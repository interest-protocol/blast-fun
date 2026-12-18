import examples from "../../src/components/blast-ui/blocks/coin/FeeSummary.example.tsx";
export default { title: "Blocks/coin/FeeSummary", argTypes: {"example":{"control":"select","options":["coin-fees-caps","coin-fees-curve","coin-fees-pool","coin-fees-claimed","coin-fee-amounts"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_fees_caps = { name: "Assigned creator", tags: ["blast-both"], globals: {}, args: {"example":"coin-fees-caps"}, parameters: {"exampleId":"coin-fees-caps","blastFrame":"both"}, render };
export const Story_coin_fees_curve = { name: "Available creator fees", tags: ["blast-both"], globals: {}, args: {"example":"coin-fees-curve"}, parameters: {"exampleId":"coin-fees-curve","blastFrame":"both"}, render };
export const Story_coin_fees_pool = { name: "Two reward tokens", tags: ["blast-both"], globals: {}, args: {"example":"coin-fees-pool"}, parameters: {"exampleId":"coin-fees-pool","blastFrame":"both"}, render };
export const Story_coin_fees_claimed = { name: "Fully claimed", tags: ["blast-both"], globals: {}, args: {"example":"coin-fees-claimed"}, parameters: {"exampleId":"coin-fees-claimed","blastFrame":"both"}, render };
export const Story_coin_fee_amounts = { name: "One party's balance in both tokens", tags: ["blast-both"], globals: {}, args: {"example":"coin-fee-amounts"}, parameters: {"exampleId":"coin-fee-amounts","blastFrame":"both"}, render };
