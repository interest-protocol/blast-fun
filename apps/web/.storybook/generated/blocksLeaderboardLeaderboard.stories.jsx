import examples from "../../src/components/blast-ui/blocks/leaderboard/Leaderboard.example.tsx";
export default { title: "Blocks/leaderboard/Leaderboard", argTypes: {"example":{"control":"select","options":["leaderboard-podium","leaderboard-pending","leaderboard-empty","leaderboard-retry"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_podium = { name: "PnL leaderboard", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-podium"}, parameters: {"exampleId":"leaderboard-podium","blastFrame":"both"}, render };
export const Story_leaderboard_pending = { name: "Waiting for rankings", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-pending"}, parameters: {"exampleId":"leaderboard-pending","blastFrame":"both"}, render };
export const Story_leaderboard_empty = { name: "No ranked wallets", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-empty"}, parameters: {"exampleId":"leaderboard-empty","blastFrame":"both"}, render };
export const Story_leaderboard_retry = { name: "Rankings unavailable", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-retry"}, parameters: {"exampleId":"leaderboard-retry","blastFrame":"both"}, render };
