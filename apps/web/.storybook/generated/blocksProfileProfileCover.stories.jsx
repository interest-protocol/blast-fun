import examples from "../../src/components/blast-ui/blocks/profile/ProfileCover.example.tsx";
export default { title: "Blocks/profile/ProfileCover", argTypes: {"example":{"control":"select","options":["profile-custom-cover","profile-add-cover","profile-replace-cover","profile-remove-cover","profile-saving-cover"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_profile_custom_cover = { name: "Public cover", tags: ["blast-both"], globals: {}, args: {"example":"profile-custom-cover"}, parameters: {"exampleId":"profile-custom-cover","blastFrame":"both"}, render };
export const Story_profile_add_cover = { name: "No cover", tags: ["blast-both"], globals: {}, args: {"example":"profile-add-cover"}, parameters: {"exampleId":"profile-add-cover","blastFrame":"both"}, render };
export const Story_profile_replace_cover = { name: "Replace or remove a cover", tags: ["blast-both"], globals: {}, args: {"example":"profile-replace-cover"}, parameters: {"exampleId":"profile-replace-cover","blastFrame":"both"}, render };
export const Story_profile_remove_cover = { name: "Uploads unavailable", tags: ["blast-both"], globals: {}, args: {"example":"profile-remove-cover"}, parameters: {"exampleId":"profile-remove-cover","blastFrame":"both"}, render };
export const Story_profile_saving_cover = { name: "Saving a cover", tags: ["blast-both"], globals: {}, args: {"example":"profile-saving-cover"}, parameters: {"exampleId":"profile-saving-cover","blastFrame":"both"}, render };
