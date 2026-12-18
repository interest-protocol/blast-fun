import examples from "../../src/components/blast-ui/AudioMenu.example.tsx";
export default { title: "Components/AudioMenu", argTypes: {"example":{"control":"select","options":["audio-menu","audio-menu-dock"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_audio_menu = { name: "Background music", tags: ["blast-both"], globals: {}, args: {"example":"audio-menu"}, parameters: {"exampleId":"audio-menu","blastFrame":"both"}, render };
export const Story_audio_menu_dock = { name: "Desktop dock with Sound shortcut", tags: ["blast-desktop"], globals: {}, args: {"example":"audio-menu-dock"}, parameters: {"exampleId":"audio-menu-dock","blastFrame":"desktop"}, render };
