import examples from "../../src/components/blast-ui/blocks/coin/AllocationDonut.example.tsx";
export default { title: "Blocks/coin/AllocationDonut", argTypes: {"example":{"control":"select","options":["coin-allocation-curve","coin-allocation-presale"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_allocation_curve = { name: "Curve coin", tags: ["blast-both"], globals: {}, args: {"example":"coin-allocation-curve"}, parameters: {"exampleId":"coin-allocation-curve","blastFrame":"both"}, render };
export const Story_coin_allocation_presale = { name: "Graduated presale with team and wallets", tags: ["blast-both"], globals: {}, args: {"example":"coin-allocation-presale"}, parameters: {"exampleId":"coin-allocation-presale","blastFrame":"both"}, render };
