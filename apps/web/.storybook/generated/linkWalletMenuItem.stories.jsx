import examples from "../../src/components/blast-ui/LinkWalletMenuItem.example.tsx";
export default { title: "Components/LinkWalletMenuItem", argTypes: {"example":{"control":"select","options":["wallet-menu-link-pending"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_wallet_menu_link_pending = { name: "Wallets menu while checking account ownership", tags: ["blast-both"], globals: {}, args: {"example":"wallet-menu-link-pending"}, parameters: {"exampleId":"wallet-menu-link-pending","blastFrame":"both"}, render };
