import examples from "../../src/components/blast-ui/blocks/vesting/ScheduleField.example.tsx";
export default { title: "Blocks/vesting/ScheduleField", argTypes: {"example":{"control":"select","options":["vesting-schedule-field"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_schedule_field = { name: "Release date", tags: ["blast-both"], globals: {}, args: {"example":"vesting-schedule-field"}, parameters: {"exampleId":"vesting-schedule-field","blastFrame":"both"}, render };
