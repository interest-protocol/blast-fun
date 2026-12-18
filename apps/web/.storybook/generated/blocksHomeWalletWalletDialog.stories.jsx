import examples from "../../src/components/blast-ui/blocks/home/wallet/WalletDialog.example.tsx";
export default { title: "Blocks/home/wallet/WalletDialog", argTypes: {"example":{"control":"select","options":["wallet-dialog-bridge"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_wallet_dialog_bridge = { name: "Wallet dialog on Bridge (the Bridge panel mounts here)", tags: ["blast-desktop"], globals: {}, args: {"example":"wallet-dialog-bridge"}, parameters: {"exampleId":"wallet-dialog-bridge","blastFrame":"desktop"}, render };
