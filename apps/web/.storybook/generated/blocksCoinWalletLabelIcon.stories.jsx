import examples from "../../src/components/blast-ui/blocks/coin/WalletLabelIcon.example.tsx";
export default { title: "Blocks/coin/WalletLabelIcon", argTypes: {"example":{"control":"select","options":["coin-wallet-tags"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_wallet_tags = { name: "Wallet labels", tags: ["blast-both"], globals: {}, args: {"example":"coin-wallet-tags"}, parameters: {"exampleId":"coin-wallet-tags","blastFrame":"both"}, render };
