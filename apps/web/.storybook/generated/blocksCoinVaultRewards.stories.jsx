import examples from "../../src/components/blast-ui/blocks/coin/VaultRewards.example.tsx";
export default { title: "Blocks/coin/VaultRewards", argTypes: {"example":{"control":"select","options":["coin-holder-rewards","coin-holder-rewards-quote","coin-shared-rewards","coin-creator-rewards"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_holder_rewards = { name: "Holder rewards", tags: ["blast-both"], globals: {}, args: {"example":"coin-holder-rewards"}, parameters: {"exampleId":"coin-holder-rewards","blastFrame":"both"}, render };
export const Story_coin_holder_rewards_quote = { name: "Holder rewards in one token", tags: ["blast-both"], globals: {}, args: {"example":"coin-holder-rewards-quote"}, parameters: {"exampleId":"coin-holder-rewards-quote","blastFrame":"both"}, render };
export const Story_coin_shared_rewards = { name: "Creator and holders", tags: ["blast-both"], globals: {}, args: {"example":"coin-shared-rewards"}, parameters: {"exampleId":"coin-shared-rewards","blastFrame":"both"}, render };
export const Story_coin_creator_rewards = { name: "Creator only", tags: ["blast-both"], globals: {}, args: {"example":"coin-creator-rewards"}, parameters: {"exampleId":"coin-creator-rewards","blastFrame":"both"}, render };
