import examples from "../../src/components/blast-ui/blocks/leaderboard/trades.example.tsx";
export default { title: "Blocks/leaderboard/trades", argTypes: {"example":{"control":"select","options":["leaderboard-trades"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_trades = { name: "Wallet with no realized sales", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-trades"}, parameters: {"exampleId":"leaderboard-trades","blastFrame":"both"}, render };
