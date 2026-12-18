import examples from "../../src/components/blast-ui/blocks/profile/identity-actions.example.tsx";
export default { title: "Blocks/profile/identity-actions", argTypes: {"example":{"control":"select","options":["profile-icon-edit","profile-icon-share","profile-icon-settings","profile-icon-invites"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_profile_icon_edit = { name: "Edit action", tags: ["blast-both"], globals: {}, args: {"example":"profile-icon-edit"}, parameters: {"exampleId":"profile-icon-edit","blastFrame":"both"}, render };
export const Story_profile_icon_share = { name: "Share action", tags: ["blast-both"], globals: {}, args: {"example":"profile-icon-share"}, parameters: {"exampleId":"profile-icon-share","blastFrame":"both"}, render };
export const Story_profile_icon_settings = { name: "Settings action", tags: ["blast-both"], globals: {}, args: {"example":"profile-icon-settings"}, parameters: {"exampleId":"profile-icon-settings","blastFrame":"both"}, render };
export const Story_profile_icon_invites = { name: "Invites action", tags: ["blast-both"], globals: {}, args: {"example":"profile-icon-invites"}, parameters: {"exampleId":"profile-icon-invites","blastFrame":"both"}, render };
