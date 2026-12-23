import { ArchiveFormatError } from "./graph";
import type { CodingHost, ObjectCoding, ObjectReader } from "./object-coding";
import { decodeVarints, encodeVarints } from "./varints";

const Key = { Text: "NSString", Attributes: "NSAttributes", Runs: "NSAttributeInfo" } as const;
const RUN_INTEGERS = 2;
const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
const length = async (host: CodingHost, self: number): Promise<number> =>
  pointer(await host.send(self, "length"));

/** A run of characters and the dictionary of attributes they share. */
interface Run {
  readonly length: number;
  readonly attributes: number;
}
/** The runs of a string, with dictionaries of the immutable class that Apple archives. */
async function runsOf(host: CodingHost, self: number): Promise<Run[]> {
  const total = await length(host, self),
    runs: Run[] = [];
  for (let at = 0; at < total;) {
    const { value, end } = await host.attributes(self, at);
    if (end <= at) throw new Error("An attributed string has an empty run.");
    const attributes = host.autorelease(pointer(await host.send(value, "copy")));
    runs.push({ length: end - at, attributes });
    at = end;
  }
  return runs;
}
/** Where an equal dictionary stands in the list, which it is added to when there is none. */
async function slotOf(host: CodingHost, dictionaries: number[], wanted: number): Promise<number> {
  for (const [slot, dictionary] of dictionaries.entries())
    if (pointer(await host.send(dictionary, "isEqual:", [wanted]))) return slot;
  return dictionaries.push(wanted) - 1;
}

async function archivedRuns(reader: ObjectReader, total: number): Promise<Run[]> {
  if (!(await reader.has(Key.Runs)))
    return [{ length: total, attributes: await reader.required(Key.Attributes, "NSDictionary") }];
  const dictionaries = await reader.members(Key.Attributes, "NSDictionary"),
    integers = decodeVarints(await reader.data(Key.Runs)),
    runs: Run[] = [];
  let covered = 0;
  for (let at = 0; at + 1 < integers.length; at += RUN_INTEGERS) {
    const [run = 0, slot = 0] = integers.slice(at, at + RUN_INTEGERS);
    const attributes = dictionaries[slot];
    if (attributes === undefined)
      throw new ArchiveFormatError(`Archived attributed string has no attributes ${slot}`);
    runs.push({ length: run, attributes });
    covered += run;
  }
  if (covered !== total || integers.length % RUN_INTEGERS)
    throw new ArchiveFormatError("Archived attribute runs do not match the length of the string");
  return runs;
}

/** An attributed string is its text and the attributes of every run. */
export const attributedStringCoding: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    await writer.property(self, "string", "object", Key.Text);
    const runs = await runsOf(host, self),
      [first, second] = runs;
    if (!first) return;
    if (!second) return writer.object(Key.Attributes, first.attributes);
    const dictionaries: number[] = [],
      integers: number[] = [];
    for (const run of runs)
      integers.push(run.length, await slotOf(host, dictionaries, run.attributes));
    await writer.object(Key.Attributes, host.array(dictionaries));
    await writer.plain(Key.Runs, encodeVarints(integers));
  },
  async decode(self, reader) {
    const { host } = reader;
    const text = await reader.required(Key.Text, "NSString"),
      total = await length(host, text);
    const cls = host.classNamed("NSMutableAttributedString");
    const made = pointer(await host.send(cls, "alloc"));
    const mutable = host.autorelease(pointer(await host.send(made, "initWithString:", [text])));
    let at = 0;
    for (const run of total ? await archivedRuns(reader, total) : []) {
      await host.send(mutable, "setAttributes:range:", [run.attributes, at, run.length]);
      at += run.length;
    }
    return pointer(await host.send(self, "initWithAttributedString:", [mutable]));
  },
};
