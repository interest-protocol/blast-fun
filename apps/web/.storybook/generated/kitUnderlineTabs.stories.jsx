import examples from "../../src/components/blast-ui/kit/UnderlineTabs.example.tsx";
export default { title: "Components/UnderlineTabs", argTypes: {"example":{"control":"select","options":["underline-tabs-home"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_underline_tabs_home = { name: "Home lists with unread posts", tags: ["blast-both"], globals: {}, args: {"example":"underline-tabs-home"}, parameters: {"exampleId":"underline-tabs-home","blastFrame":"both"}, render };
