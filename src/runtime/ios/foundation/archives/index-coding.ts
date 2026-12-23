import { NOT_FOUND } from "../index-paths";
import { ArchiveFormatError } from "./graph";
import type { ObjectCoding, ObjectReader } from "./object-coding";
import { decodeVarints, encodeVarints } from "./varints";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
async function requiredCount(reader: ObjectReader, key: string): Promise<number> {
  const count = await reader.requiredInteger(key);
  if (count < 0) throw new ArchiveFormatError(`Archived value for key '${key}' is negative`);
  return count;
}
/** Packed integers under a key, as many as the archive says there are. */
async function packed(reader: ObjectReader, key: string, count: number): Promise<number[]> {
  const values = decodeVarints(await reader.data(key));
  if (values.length !== count)
    throw new ArchiveFormatError(`Archived value for key '${key}' does not hold ${count} integers`);
  return values;
}

const PathKey = {
  Length: "NSIndexPathLength",
  Value: "NSIndexPathValue",
  Data: "NSIndexPathData",
} as const;
export const indexPathCoding: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const indexes: number[] = [];
    const length = pointer(await host.send(self, "length"));
    for (let position = 0; position < length; position++)
      indexes.push(pointer(await host.send(self, "indexAtPosition:", [position])));
    const [first] = indexes;
    await writer.integer(PathKey.Length, length);
    if (first === undefined) return;
    if (length === 1) await writer.integer(PathKey.Value, first);
    else await writer.plain(PathKey.Data, encodeVarints(indexes));
  },
  async decode(self, reader) {
    const { host } = reader;
    const length = await requiredCount(reader, PathKey.Length);
    if (!length) return pointer(await host.send(self, "init"));
    const indexes =
      length === 1
        ? [await reader.requiredInteger(PathKey.Value)]
        : await packed(reader, PathKey.Data, length);
    return host.lend(new Uint8Array(Uint32Array.from(indexes).buffer), async (address) =>
      pointer(await host.send(self, "initWithIndexes:length:", [address, length])),
    );
  },
};

const SetKey = {
  Count: "NSRangeCount",
  Location: "NSLocation",
  Length: "NSLength",
  Data: "NSRangeData",
} as const;
const RANGE_INTEGERS = 2;
/** Every index of a set is kept by itself, so a damaged length must not fill the memory. */
const MAXIMUM_INDEXES = 1_048_576;

/** The locations and lengths of the ranges of a set, one after the other. */
async function archivedRanges(reader: ObjectReader): Promise<number[]> {
  const count = await requiredCount(reader, SetKey.Count);
  if (!count) return [];
  if (count > 1) return packed(reader, SetKey.Data, count * RANGE_INTEGERS);
  return [await requiredCount(reader, SetKey.Location), await requiredCount(reader, SetKey.Length)];
}
export const indexSetCoding: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const ranges: number[] = [];
    for (
      let index = pointer(await host.send(self, "firstIndex"));
      index !== NOT_FOUND;
      index = pointer(await host.send(self, "indexGreaterThanIndex:", [index]))
    ) {
      const [start = 0, length = 0] = ranges.slice(-RANGE_INTEGERS);
      if (ranges.length && start + length === index) ranges[ranges.length - 1] = length + 1;
      else ranges.push(index, 1);
    }
    const [location, length = 0] = ranges;
    await writer.integer(SetKey.Count, ranges.length / RANGE_INTEGERS);
    if (location === undefined) return;
    if (ranges.length === RANGE_INTEGERS) {
      await writer.integer(SetKey.Location, location);
      await writer.integer(SetKey.Length, length);
    } else await writer.plain(SetKey.Data, encodeVarints(ranges));
  },
  async decode(self, reader) {
    const { host } = reader;
    const ranges = await archivedRanges(reader);
    const mutable = pointer(await host.send(host.classNamed("NSMutableIndexSet"), "indexSet"));
    let total = 0;
    for (let at = 0; at < ranges.length; at += RANGE_INTEGERS) {
      const [location = 0, length = 0] = ranges.slice(at, at + RANGE_INTEGERS);
      total += length;
      if (location + length > NOT_FOUND)
        throw new ArchiveFormatError(`Archived index range {${location}, ${length}} is too long`);
      if (total > MAXIMUM_INDEXES)
        throw new ArchiveFormatError(`Archived index set has more than ${MAXIMUM_INDEXES} indexes`);
      await host.send(mutable, "addIndexesInRange:", [location, length]);
    }
    return pointer(await host.send(self, "initWithIndexSet:", [mutable]));
  },
};
