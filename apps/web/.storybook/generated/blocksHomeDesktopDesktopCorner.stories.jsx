import examples from "../../src/components/blast-ui/blocks/home/desktop/DesktopCorner.example.tsx";
export default { title: "Blocks/home/desktop/DesktopCorner", argTypes: {"example":{"control":"select","options":["desktop-corner","desktop-corner-sound-off"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_desktop_corner = { name: "Corner with Sound, X, Telegram, Docs, How Blast works and service status", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-corner"}, parameters: {"exampleId":"desktop-corner","blastFrame":"desktop"}, render };
export const Story_desktop_corner_sound_off = { name: "Corner, sound off", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-corner-sound-off"}, parameters: {"exampleId":"desktop-corner-sound-off","blastFrame":"desktop"}, render };
