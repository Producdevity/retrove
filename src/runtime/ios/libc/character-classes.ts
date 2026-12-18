/** POSIX character classes of the C locale as bracket-expression fragments (ASCII only). */
export const CLASS_FRAGMENTS: Readonly<Record<string, string>> = {
  alpha: "A-Za-z",
  digit: "0-9",
  alnum: "0-9A-Za-z",
  upper: "A-Z",
  lower: "a-z",
  space: " \\t\\n\\v\\f\\r",
  blank: " \\t",
  punct: "!-/:-@\\[-`{-~",
  print: " -~",
  graph: "!-~",
  cntrl: "\\x00-\\x1f\\x7f",
  xdigit: "0-9A-Fa-f",
};

const MATCHERS = new Map<string, RegExp>(
  Object.entries(CLASS_FRAGMENTS).map(([name, fragment]) => [name, new RegExp(`[${fragment}]`)]),
);

/** Whether a one-character string belongs to the named class; undefined for unknown names. */
export function inClass(name: string, character: string): boolean | undefined {
  return MATCHERS.get(name)?.test(character);
}
