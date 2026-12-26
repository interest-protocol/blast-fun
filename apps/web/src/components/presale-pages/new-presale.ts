/** Marks the visit of a creator whose presale is on Sui but may not be on our server yet: its page then waits for it instead of saying "Nothing here". */
const NEW = "new";

export const newPresaleHref = (presaleId: string) => `/presale/${presaleId}?${NEW}=1`;

export const isNewPresale = (search: Readonly<Record<string, string | string[] | undefined>>) => search[NEW] === "1";
