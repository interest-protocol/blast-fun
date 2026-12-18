import examples from "../../src/components/blast-ui/blocks/coin/BondSummary.example.tsx";
export default { title: "Blocks/coin/BondSummary", argTypes: {"example":{"control":"select","options":["coin-bond-remaining","coin-bond-estimate","coin-bond-filled"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_bond_remaining = { name: "Long amount remaining", tags: ["blast-both"], globals: {}, args: {"example":"coin-bond-remaining"}, parameters: {"exampleId":"coin-bond-remaining","blastFrame":"both"}, render };
export const Story_coin_bond_estimate = { name: "Trade preview", tags: ["blast-both"], globals: {}, args: {"example":"coin-bond-estimate"}, parameters: {"exampleId":"coin-bond-estimate","blastFrame":"both"}, render };
export const Story_coin_bond_filled = { name: "Filled", tags: ["blast-both"], globals: {}, args: {"example":"coin-bond-filled"}, parameters: {"exampleId":"coin-bond-filled","blastFrame":"both"}, render };
