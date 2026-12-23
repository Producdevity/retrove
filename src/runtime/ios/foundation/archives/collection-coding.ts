import { attributedStringCoding } from "./attributed-string-coding";
import { ArchiveFormatError } from "./graph";
import { indexPathCoding, indexSetCoding } from "./index-coding";
import {
  installObjectCoding,
  type CodingHost,
  type ObjectCoding,
  type ObjectReader,
} from "./object-coding";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
const count = async (host: CodingHost, self: number, selector = "count"): Promise<number> =>
  pointer(await host.send(self, selector));

/** The numbered objects under a prefix, up to the first one missing. */
async function numbered(reader: ObjectReader, prefix: string): Promise<number[]> {
  const objects: number[] = [];
  while (await reader.has(`${prefix}${objects.length}`))
    objects.push(await reader.object(`${prefix}${objects.length}`));
  return objects;
}
const ORDERED_PREFIX = "NS.object.";
const orderedSet: ObjectCoding = {
  async encode(self, writer) {
    const total = await count(writer.host, self);
    for (let index = 0; index < total; index++)
      await writer.object(
        `${ORDERED_PREFIX}${index}`,
        pointer(await writer.host.send(self, "objectAtIndex:", [index])),
      );
  },
  async decode(self, reader) {
    const objects = reader.host.array(await numbered(reader, ORDERED_PREFIX));
    return pointer(await reader.host.send(self, "initWithArray:", [objects]));
  },
};

const Counted = { Object: "NS.object", Count: "NS.count" } as const;
/** Members are counted one by one, so a damaged count must not fill the memory. */
const MAXIMUM_MEMBERS = 1_048_576;
const countedSet: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const members = pointer(await host.send(self, "allObjects"));
    const total = await count(host, members);
    for (let index = 0; index < total; index++) {
      const member = pointer(await host.send(members, "objectAtIndex:", [index]));
      await writer.object(`${Counted.Object}${index}`, member);
      await writer.integer(
        `${Counted.Count}${index}`,
        pointer(await host.send(self, "countForObject:", [member])),
      );
    }
  },
  async decode(self, reader) {
    const { host } = reader;
    const members: number[] = [];
    for (const [index, member] of (await numbered(reader, Counted.Object)).entries()) {
      const times = await reader.integer(`${Counted.Count}${index}`);
      if (times < 0 || members.length + times > MAXIMUM_MEMBERS)
        throw new ArchiveFormatError(`Archived counted set holds an object ${times} times`);
      members.push(...Array.from({ length: times }, () => member));
    }
    return pointer(await host.send(self, "initWithArray:", [host.array(members)]));
  },
};

/** NSCoding for the collections and strings that keyed archives do not have a layout of their own for. */
export function installCollectionCoding(host: CodingHost): void {
  installObjectCoding(host, "NSOrderedSet", orderedSet);
  installObjectCoding(host, "NSCountedSet", countedSet);
  installObjectCoding(host, "NSIndexPath", indexPathCoding);
  installObjectCoding(host, "NSIndexSet", indexSetCoding);
  installObjectCoding(host, "NSAttributedString", attributedStringCoding);
}
