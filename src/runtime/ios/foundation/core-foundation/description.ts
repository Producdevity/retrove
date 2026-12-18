const HEX = 16;

/** The CFCopyDescription text of a collection: its type, address, size and one line per item. */
export function describeCollection(
  type: string,
  pointer: number,
  count: number,
  lines: readonly string[],
): string {
  const items = lines.map((line, index) => `\t${index} : ${line}\n`).join("");
  return `<${type} 0x${pointer.toString(HEX)}>{count = ${count}, values = (\n${items})}`;
}
