import examples from "../../src/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.example.tsx";
export default { title: "Blocks/home/wallet/PhoneWalletFlowSheet", argTypes: {"example":{"control":"select","options":["wallet-phone-bridge"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_wallet_phone_bridge = { name: "Phone wallet, Bridge flow sheet (the Bridge panel mounts here)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"wallet-phone-bridge"}, parameters: {"exampleId":"wallet-phone-bridge","blastFrame":"phone"}, render };
