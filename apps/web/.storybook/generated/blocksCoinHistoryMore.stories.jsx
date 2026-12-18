import examples from "../../src/components/blast-ui/blocks/coin/HistoryMore.example.tsx";
export default { title: "Blocks/coin/HistoryMore", argTypes: {"example":{"control":"select","options":["coin-history-more","coin-history-loading","coin-history-retry"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_history_more = { name: "More rows available", tags: ["blast-both"], globals: {}, args: {"example":"coin-history-more"}, parameters: {"exampleId":"coin-history-more","blastFrame":"both"}, render };
export const Story_coin_history_loading = { name: "Loading another page", tags: ["blast-both"], globals: {}, args: {"example":"coin-history-loading"}, parameters: {"exampleId":"coin-history-loading","blastFrame":"both"}, render };
export const Story_coin_history_retry = { name: "Retry older trades", tags: ["blast-both"], globals: {}, args: {"example":"coin-history-retry"}, parameters: {"exampleId":"coin-history-retry","blastFrame":"both"}, render };
