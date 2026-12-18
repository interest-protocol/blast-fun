import examples from "../../src/components/blast-ui/CopyAddress.example.tsx";
export default { title: "Components/CopyAddress", argTypes: {"example":{"control":"select","options":["copy-wallet","copy-token"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_copy_wallet = { name: "Wallet address", tags: ["blast-both"], globals: {}, args: {"example":"copy-wallet"}, parameters: {"exampleId":"copy-wallet","blastFrame":"both"}, render };
export const Story_copy_token = { name: "Coin type", tags: ["blast-both"], globals: {}, args: {"example":"copy-token"}, parameters: {"exampleId":"copy-token","blastFrame":"both"}, render };
