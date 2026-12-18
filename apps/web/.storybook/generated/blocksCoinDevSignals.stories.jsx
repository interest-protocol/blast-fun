import examples from "../../src/components/blast-ui/blocks/coin/DevSignals.example.tsx";
export default { title: "Blocks/coin/DevSignals", argTypes: {"example":{"control":"select","options":["coin-dev-vested","coin-dev-vested-single","coin-dev-transferred"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_dev_vested = { name: "Dev vested", tags: ["blast-both"], globals: {}, args: {"example":"coin-dev-vested"}, parameters: {"exampleId":"coin-dev-vested","blastFrame":"both"}, render };
export const Story_coin_dev_vested_single = { name: "Dev vested once (opens the schedule)", tags: ["blast-both"], globals: {}, args: {"example":"coin-dev-vested-single"}, parameters: {"exampleId":"coin-dev-vested-single","blastFrame":"both"}, render };
export const Story_coin_dev_transferred = { name: "Dev transferred", tags: ["blast-both"], globals: {}, args: {"example":"coin-dev-transferred"}, parameters: {"exampleId":"coin-dev-transferred","blastFrame":"both"}, render };
