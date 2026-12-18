import examples from "../../src/components/blast-ui/blocks/profile/HistoryRow.example.tsx";
export default { title: "Blocks/profile/HistoryRow", argTypes: {"example":{"control":"select","options":["history-trades","history-movement","history-rewards","history-loading"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_history_trades = { name: "Trading activity", tags: ["blast-both"], globals: {}, args: {"example":"history-trades"}, parameters: {"exampleId":"history-trades","blastFrame":"both"}, render };
export const Story_history_movement = { name: "Sent and received", tags: ["blast-both"], globals: {}, args: {"example":"history-movement"}, parameters: {"exampleId":"history-movement","blastFrame":"both"}, render };
export const Story_history_rewards = { name: "Reward and presale claim", tags: ["blast-both"], globals: {}, args: {"example":"history-rewards"}, parameters: {"exampleId":"history-rewards","blastFrame":"both"}, render };
export const Story_history_loading = { name: "Loading: rows in the real row's shape", tags: ["blast-both"], globals: {}, args: {"example":"history-loading"}, parameters: {"exampleId":"history-loading","blastFrame":"both"}, render };
