import examples from "../../src/components/blast-ui/blocks/home/desktop/DesktopRail.example.tsx";
export default { title: "Blocks/home/desktop/DesktopRail", argTypes: {"example":{"control":"select","options":["desktop-rail","desktop-rail-picture","desktop-rail-more","desktop-rail-search"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_desktop_rail = { name: "Rail (board)", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-rail"}, parameters: {"exampleId":"desktop-rail","blastFrame":"desktop"}, render };
export const Story_desktop_rail_picture = { name: "Rail, reader with a profile picture", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-rail-picture"}, parameters: {"exampleId":"desktop-rail-picture","blastFrame":"desktop"}, render };
export const Story_desktop_rail_more = { name: "Home utilities and links", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-rail-more"}, parameters: {"exampleId":"desktop-rail-more","blastFrame":"desktop"}, render };
export const Story_desktop_rail_search = { name: "Rail on Search, signed out (no profile ball)", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-rail-search"}, parameters: {"exampleId":"desktop-rail-search","blastFrame":"desktop"}, render };
