/** A filter's name, saying so when the rows do not go by it. */
export const filterName = (label: string, notApplied = false) => notApplied ? `${label}, not applied` : label;
