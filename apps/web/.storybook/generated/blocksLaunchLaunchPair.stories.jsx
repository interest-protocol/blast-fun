import examples from "../../src/components/blast-ui/blocks/launch/LaunchPair.example.tsx";
export default { title: "Blocks/launch/LaunchPair", argTypes: {"example":{"control":"select","options":["launch-pair","launch-pair-open","launch-pair-usdc","launch-pair-locked"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_launch_pair = { name: "Trading pair", tags: ["blast-both"], globals: {}, args: {"example":"launch-pair"}, parameters: {"exampleId":"launch-pair","blastFrame":"both"}, render };
export const Story_launch_pair_open = { name: "Pair picker open", tags: ["blast-both"], globals: {}, args: {"example":"launch-pair-open"}, parameters: {"exampleId":"launch-pair-open","blastFrame":"both"}, render };
export const Story_launch_pair_usdc = { name: "USDC selected", tags: ["blast-both"], globals: {}, args: {"example":"launch-pair-usdc"}, parameters: {"exampleId":"launch-pair-usdc","blastFrame":"both"}, render };
export const Story_launch_pair_locked = { name: "Only one pair available", tags: ["blast-both"], globals: {}, args: {"example":"launch-pair-locked"}, parameters: {"exampleId":"launch-pair-locked","blastFrame":"both"}, render };
