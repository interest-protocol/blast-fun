import examples from "../../src/components/blast-ui/blocks/home/desktop/DesktopHotkeys.example.tsx";
export default { title: "Blocks/home/desktop/DesktopHotkeys", argTypes: {"example":{"control":"select","options":["desktop-hotkeys"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_desktop_hotkeys = { name: "Edit or reset Home shortcuts", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-hotkeys"}, parameters: {"exampleId":"desktop-hotkeys","blastFrame":"desktop"}, render };
