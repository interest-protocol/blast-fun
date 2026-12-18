import examples from "../../src/components/blast-ui/blocks/vesting/VestingChart.example.tsx";
export default { title: "Blocks/vesting/VestingChart", argTypes: {"example":{"control":"select","options":["vesting-vesting-chart","vesting-weekly-releases","vesting-daily-cliff"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_vesting_chart = { name: "Unlock curve", tags: ["blast-both"], globals: {}, args: {"example":"vesting-vesting-chart"}, parameters: {"exampleId":"vesting-vesting-chart","blastFrame":"both"}, render };
export const Story_vesting_weekly_releases = { name: "Weekly releases", tags: ["blast-both"], globals: {}, args: {"example":"vesting-weekly-releases"}, parameters: {"exampleId":"vesting-weekly-releases","blastFrame":"both"}, render };
export const Story_vesting_daily_cliff = { name: "Daily releases after a 30-day cliff", tags: ["blast-both"], globals: {}, args: {"example":"vesting-daily-cliff"}, parameters: {"exampleId":"vesting-daily-cliff","blastFrame":"both"}, render };
