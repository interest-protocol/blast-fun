import examples from "../../src/components/blast-ui/blocks/leaderboard/art.example.tsx";
export default { title: "Blocks/leaderboard/art", argTypes: {"example":{"control":"select","options":["leaderboard-medals"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_medals = { name: "Gold, silver and bronze", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-medals"}, parameters: {"exampleId":"leaderboard-medals","blastFrame":"both"}, render };
