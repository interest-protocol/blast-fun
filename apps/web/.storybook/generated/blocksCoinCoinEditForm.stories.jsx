import examples from "../../src/components/blast-ui/blocks/coin/CoinEditForm.example.tsx";
export default { title: "Blocks/coin/CoinEditForm", argTypes: {"example":{"control":"select","options":["coin-edit","coin-edit-busy","coin-edit-check","coin-edit-failed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_edit = { name: "Admin editing", tags: ["blast-both"], globals: {}, args: {"example":"coin-edit"}, parameters: {"exampleId":"coin-edit","blastFrame":"both"}, render };
export const Story_coin_edit_busy = { name: "Wallet approval", tags: ["blast-both"], globals: {}, args: {"example":"coin-edit-busy"}, parameters: {"exampleId":"coin-edit-busy","blastFrame":"both"}, render };
export const Story_coin_edit_check = { name: "Previous transaction", tags: ["blast-both"], globals: {}, args: {"example":"coin-edit-check"}, parameters: {"exampleId":"coin-edit-check","blastFrame":"both"}, render };
export const Story_coin_edit_failed = { name: "Retry changes", tags: ["blast-both"], globals: {}, args: {"example":"coin-edit-failed"}, parameters: {"exampleId":"coin-edit-failed","blastFrame":"both"}, render };
