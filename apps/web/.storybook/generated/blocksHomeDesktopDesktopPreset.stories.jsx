import examples from "../../src/components/blast-ui/blocks/home/desktop/DesktopPreset.example.tsx";
export default { title: "Blocks/home/desktop/DesktopPreset", argTypes: {"example":{"control":"select","options":["desktop-preset-empty"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_desktop_preset_empty = { name: "Quick Buy Settings with an empty wallet", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-preset-empty"}, parameters: {"exampleId":"desktop-preset-empty","blastFrame":"desktop"}, render };
