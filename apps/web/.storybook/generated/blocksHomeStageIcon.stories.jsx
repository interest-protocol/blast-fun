import examples from "../../src/components/blast-ui/blocks/home/StageIcon.example.tsx";
export default { title: "Blocks/home/StageIcon", argTypes: {"example":{"control":"select","options":["stage-icons"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_stage_icons = { name: "Stage marks looping: bomb (New), flame (Bonding), rocket (Graduated)", tags: ["blast-desktop"], globals: {}, args: {"example":"stage-icons"}, parameters: {"exampleId":"stage-icons","blastFrame":"desktop"}, render };
