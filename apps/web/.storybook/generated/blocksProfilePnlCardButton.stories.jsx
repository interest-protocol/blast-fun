import examples from "../../src/components/blast-ui/blocks/profile/PnlCardButton.example.tsx";
export default { title: "Blocks/profile/PnlCardButton", argTypes: {"example":{"control":"select","options":["card-account","card-coin"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_card_account = { name: "Account card", tags: ["blast-both"], globals: {}, args: {"example":"card-account"}, parameters: {"exampleId":"card-account","blastFrame":"both"}, render };
export const Story_card_coin = { name: "Coin card", tags: ["blast-both"], globals: {}, args: {"example":"card-coin"}, parameters: {"exampleId":"card-coin","blastFrame":"both"}, render };
