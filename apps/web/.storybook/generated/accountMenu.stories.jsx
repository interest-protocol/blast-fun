import examples from "../../src/components/blast-ui/AccountMenu.example.tsx";
export default { title: "Components/AccountMenu", argTypes: {"example":{"control":"select","options":["account-menu","account-menu-closed","account-menu-long","account-menu-switching","account-menu-guest","account-menu-phone"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_account_menu = { name: "Open", tags: ["blast-both"], globals: {}, args: {"example":"account-menu"}, parameters: {"exampleId":"account-menu","blastFrame":"both"}, render };
export const Story_account_menu_closed = { name: "Closed", tags: ["blast-both"], globals: {}, args: {"example":"account-menu-closed"}, parameters: {"exampleId":"account-menu-closed","blastFrame":"both"}, render };
export const Story_account_menu_long = { name: "Long display name", tags: ["blast-both"], globals: {}, args: {"example":"account-menu-long"}, parameters: {"exampleId":"account-menu-long","blastFrame":"both"}, render };
export const Story_account_menu_switching = { name: "Switching wallets", tags: ["blast-both"], globals: {}, args: {"example":"account-menu-switching"}, parameters: {"exampleId":"account-menu-switching","blastFrame":"both"}, render };
export const Story_account_menu_guest = { name: "Signed out with sound controls", tags: ["blast-both"], globals: {}, args: {"example":"account-menu-guest"}, parameters: {"exampleId":"account-menu-guest","blastFrame":"both"}, render };
export const Story_account_menu_phone = { name: "Phone sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"account-menu-phone"}, parameters: {"exampleId":"account-menu-phone","blastFrame":"phone"}, render };
