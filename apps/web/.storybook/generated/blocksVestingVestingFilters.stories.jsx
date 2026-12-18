import examples from "../../src/components/blast-ui/blocks/vesting/VestingFilters.example.tsx";
export default { title: "Blocks/vesting/VestingFilters", argTypes: {"example":{"control":"select","options":["vesting-all-filters","vesting-dev-filters"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_all_filters = { name: "All vestings", tags: ["blast-both"], globals: {}, args: {"example":"vesting-all-filters"}, parameters: {"exampleId":"vesting-all-filters","blastFrame":"both"}, render };
export const Story_vesting_dev_filters = { name: "Cancelable developer vestings", tags: ["blast-both"], globals: {}, args: {"example":"vesting-dev-filters"}, parameters: {"exampleId":"vesting-dev-filters","blastFrame":"both"}, render };
