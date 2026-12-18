import examples from "../../src/components/blast-ui/blocks/vesting/WalletAddressField.example.tsx";
export default { title: "Blocks/vesting/WalletAddressField", argTypes: {"example":{"control":"select","options":["vesting-wallet-address-field","vesting-wallet-address-permanent"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_wallet_address_field = { name: "Beneficiary", tags: ["blast-both"], globals: {}, args: {"example":"vesting-wallet-address-field"}, parameters: {"exampleId":"vesting-wallet-address-field","blastFrame":"both"}, render };
export const Story_vesting_wallet_address_permanent = { name: "Recipient: your wallet, permanent", tags: ["blast-both"], globals: {}, args: {"example":"vesting-wallet-address-permanent"}, parameters: {"exampleId":"vesting-wallet-address-permanent","blastFrame":"both"}, render };
