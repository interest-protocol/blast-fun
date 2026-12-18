import examples from "../../src/components/blast-ui/blocks/leaderboard/effects.example.tsx";
export default { title: "Blocks/leaderboard/effects", argTypes: {"example":{"control":"select","options":["leaderboard-celebration"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_celebration = { name: "Fireworks, music and pause", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-celebration"}, parameters: {"exampleId":"leaderboard-celebration","blastFrame":"both"}, render };
