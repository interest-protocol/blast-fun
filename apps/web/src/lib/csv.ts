/** One quoted CSV cell. A spreadsheet runs text that starts like a formula, so that text gets a leading quote. */
function csvCell(value: string | null) {
  const raw = value ?? "";
  const safe = /^[\s\uFEFF]*[=+@-]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csvLine(cells: readonly (string | null)[]) {
  return cells.map(csvCell).join(",") + "\r\n";
}
