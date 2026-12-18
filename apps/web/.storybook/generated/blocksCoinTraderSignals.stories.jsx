import examples from "../../src/components/blast-ui/blocks/coin/TraderSignals.example.tsx";
export default { title: "Blocks/coin/TraderSignals", argTypes: {"example":{"control":"select","options":["coin-signals-inspect"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_signals_inspect = { name: "Inspect overlapping groups and opposite trades", tags: ["blast-both"], globals: {}, args: {"example":"coin-signals-inspect"}, parameters: {"exampleId":"coin-signals-inspect","blastFrame":"both"}, render };
