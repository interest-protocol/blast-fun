import examples from "../../src/components/blast-ui/blocks/leaderboard/Face.example.tsx";
export default { title: "Blocks/leaderboard/Face", argTypes: {"example":{"control":"select","options":["leaderboard-face"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_face = { name: "Public and anonymous accounts", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-face"}, parameters: {"exampleId":"leaderboard-face","blastFrame":"both"}, render };
