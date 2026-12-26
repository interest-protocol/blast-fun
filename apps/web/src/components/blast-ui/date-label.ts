// The server and WebKit disagree on en-GB's short September. Keep the same
// compact date through hydration, including when a release crosses midnight.
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

export function shortUtcDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(2, "0").slice(-2);
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ’${year}`;
}
