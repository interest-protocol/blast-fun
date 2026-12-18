import examples from "../../src/components/blast-ui/Icons.example.tsx";
export default { title: "Components/Icons", argTypes: {"example":{"control":"select","options":["coin-creator-icons","coin-resource-icons","coin-sell-burn-icon","replay-control-icons"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_creator_icons = { name: "Creator and claim", tags: ["blast-both"], globals: {}, args: {"example":"coin-creator-icons"}, parameters: {"exampleId":"coin-creator-icons","blastFrame":"both"}, render };
export const Story_coin_resource_icons = { name: "Website, docs and audit", tags: ["blast-both"], globals: {}, args: {"example":"coin-resource-icons"}, parameters: {"exampleId":"coin-resource-icons","blastFrame":"both"}, render };
export const Story_coin_sell_burn_icon = { name: "Sell burn", tags: ["blast-both"], globals: {}, args: {"example":"coin-sell-burn-icon"}, parameters: {"exampleId":"coin-sell-burn-icon","blastFrame":"both"}, render };
export const Story_replay_control_icons = { name: "Replay controls", tags: ["blast-both"], globals: {}, args: {"example":"replay-control-icons"}, parameters: {"exampleId":"replay-control-icons","blastFrame":"both"}, render };
