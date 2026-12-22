export function plain(text: string): string {
  return text.replace(/[\r\n]+/gu, " ").replace(/[\\|`*_<>[\]]/gu, "\\$&");
}
export function code(text: string): string {
  return `\`${text.replace(/[`\r\n]/gu, " ").replaceAll("|", "\\|")}\``;
}
export function table(
  headings: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string[] {
  return [headings, headings.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |`);
}
export function listed(names: readonly string[], limit: number): string {
  const more = names.length - limit;
  return names.slice(0, limit).join(", ") + (more > 0 ? ` and ${more} more` : "");
}
/** A section, or nothing when it has no rows. */
export function section(
  title: string,
  note: string,
  rows: number,
  lines: readonly string[],
): string[] {
  return rows ? ["", `## ${title}`, "", ...(note ? [note, ""] : []), ...lines] : [];
}
