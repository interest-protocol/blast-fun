import examples from "../../src/components/blast-ui/blocks/home/wallet/WalletDeposit.example.tsx";
export default { title: "Blocks/home/wallet/WalletDeposit", argTypes: {"example":{"control":"select","options":["wallet-deposit","wallet-phone-deposit"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_wallet_deposit = { name: "Wallet, Deposit: QR, address and copy, as on the board", tags: ["blast-desktop"], globals: {}, args: {"example":"wallet-deposit"}, parameters: {"exampleId":"wallet-deposit","blastFrame":"desktop"}, render };
export const Story_wallet_phone_deposit = { name: "Phone wallet, Deposit flow sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"wallet-phone-deposit"}, parameters: {"exampleId":"wallet-phone-deposit","blastFrame":"phone"}, render };
