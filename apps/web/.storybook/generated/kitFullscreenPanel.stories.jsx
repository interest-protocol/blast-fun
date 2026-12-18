import examples from "../../src/components/blast-ui/kit/FullscreenPanel.example.tsx";
export default { title: "Components/FullscreenPanel", argTypes: {"example":{"control":"select","options":["coin-fullscreen"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_fullscreen = { name: "Expand and restore focus", tags: ["blast-both"], globals: {}, args: {"example":"coin-fullscreen"}, parameters: {"exampleId":"coin-fullscreen","blastFrame":"both"}, render };
