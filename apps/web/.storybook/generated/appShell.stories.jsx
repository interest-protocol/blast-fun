import examples from "../../src/components/blast-ui/AppShell.example.tsx";
export default { title: "Components/AppShell", argTypes: {"example":{"control":"select","options":["shell-home-guest","shell-account","shell-more-current"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_shell_home_guest = { name: "Guest utilities with Home hotkeys", tags: ["blast-desktop"], globals: {}, args: {"example":"shell-home-guest"}, parameters: {"exampleId":"shell-home-guest","blastFrame":"desktop"}, render };
export const Story_shell_account = { name: "Account and utilities away from Home", tags: ["blast-desktop"], globals: {}, args: {"example":"shell-account"}, parameters: {"exampleId":"shell-account","blastFrame":"desktop"}, render };
export const Story_shell_more_current = { name: "More holds Vesting and Airdrop, current on a tool page", tags: ["blast-desktop"], globals: {}, args: {"example":"shell-more-current"}, parameters: {"exampleId":"shell-more-current","blastFrame":"desktop"}, render };
