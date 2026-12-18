import examples from "../../src/components/blast-ui/kit/Switch.example.tsx";
export default { title: "Components/Switch", argTypes: {"example":{"control":"select","options":["switch-verified","switch-on","switch-settings","switch-sound-sm","switch-busy","switch-disabled"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_switch_verified = { name: "Off (Verified filter)", tags: ["blast-both"], globals: {}, args: {"example":"switch-verified"}, parameters: {"exampleId":"switch-verified","blastFrame":"both"}, render };
export const Story_switch_on = { name: "On", tags: ["blast-both"], globals: {}, args: {"example":"switch-on"}, parameters: {"exampleId":"switch-on","blastFrame":"both"}, render };
export const Story_switch_settings = { name: "Settings row (Sound mixer)", tags: ["blast-both"], globals: {}, args: {"example":"switch-settings"}, parameters: {"exampleId":"switch-settings","blastFrame":"both"}, render };
export const Story_switch_sound_sm = { name: "Small, on (Sound)", tags: ["blast-desktop"], globals: {}, args: {"example":"switch-sound-sm"}, parameters: {"exampleId":"switch-sound-sm","blastFrame":"desktop"}, render };
export const Story_switch_busy = { name: "Saving", tags: ["blast-both"], globals: {}, args: {"example":"switch-busy"}, parameters: {"exampleId":"switch-busy","blastFrame":"both"}, render };
export const Story_switch_disabled = { name: "Unavailable", tags: ["blast-both"], globals: {}, args: {"example":"switch-disabled"}, parameters: {"exampleId":"switch-disabled","blastFrame":"both"}, render };
