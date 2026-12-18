import examples from "../../src/components/blast-ui/kit/icons.example.tsx";
export default { title: "Components/icons", argTypes: {"example":{"control":"select","options":["schedule-symbols","vesting-lock-icon","leaderboard-icon","airdrop-icon"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_schedule_symbols = { name: "Schedule states and amounts", tags: ["blast-both"], globals: {}, args: {"example":"schedule-symbols"}, parameters: {"exampleId":"schedule-symbols","blastFrame":"both"}, render };
export const Story_vesting_lock_icon = { name: "Closed padlock", tags: ["blast-both"], globals: {}, args: {"example":"vesting-lock-icon"}, parameters: {"exampleId":"vesting-lock-icon","blastFrame":"both"}, render };
export const Story_leaderboard_icon = { name: "Crowned podium", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-icon"}, parameters: {"exampleId":"leaderboard-icon","blastFrame":"both"}, render };
export const Story_airdrop_icon = { name: "Parachute with a crate", tags: ["blast-both"], globals: {}, args: {"example":"airdrop-icon"}, parameters: {"exampleId":"airdrop-icon","blastFrame":"both"}, render };
