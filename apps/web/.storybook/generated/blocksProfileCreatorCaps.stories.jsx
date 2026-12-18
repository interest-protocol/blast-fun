import examples from "../../src/components/blast-ui/blocks/profile/CreatorCaps.example.tsx";
export default { title: "Blocks/profile/CreatorCaps", argTypes: {"example":{"control":"select","options":["creator-caps-ready","creator-caps-setup","creator-caps-alert"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_creator_caps_ready = { name: "Creator caps", tags: ["blast-both"], globals: {}, args: {"example":"creator-caps-ready"}, parameters: {"exampleId":"creator-caps-ready","blastFrame":"both"}, render };
export const Story_creator_caps_setup = { name: "Set up a wallet", tags: ["blast-both"], globals: {}, args: {"example":"creator-caps-setup"}, parameters: {"exampleId":"creator-caps-setup","blastFrame":"both"}, render };
export const Story_creator_caps_alert = { name: "Creator cap notification", tags: ["blast-both"], globals: {}, args: {"example":"creator-caps-alert"}, parameters: {"exampleId":"creator-caps-alert","blastFrame":"both"}, render };
