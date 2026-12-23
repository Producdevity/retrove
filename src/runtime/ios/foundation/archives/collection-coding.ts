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
      members.push(...Array.from({ length: times }, () => member));
    }
    return pointer(await host.send(self, "initWithArray:", [host.array(members)]));
  },
};

const PATH_KEY = "NSIndexPathIndexes";
const wholeNumbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.map((item) => Number(item)) : [];
const indexPath: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const indexes: number[] = [];
    const length = await count(host, self, "length");
    for (let position = 0; position < length; position++)
      indexes.push(pointer(await host.send(self, "indexAtPosition:", [position])));
    await writer.plain(PATH_KEY, indexes);
  },
  async decode(self, reader) {
    const { host } = reader;
    const [first, ...rest] = wholeNumbers(await reader.plain(PATH_KEY));
    if (first === undefined) return pointer(await host.send(self, "init"));
    let path = pointer(
      await host.send(host.classNamed("NSIndexPath"), "indexPathWithIndex:", [first]),
    );
    for (const index of rest)
      path = pointer(await host.send(path, "indexPathByAddingIndex:", [index]));
    return reader.replace(self, path);
  },
};

const RANGES_KEY = "NSRanges";
const RANGE_WORDS = 2;
const NOT_FOUND = 0x7fffffff;
const indexSet: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const ranges: number[] = [];
    for (
      let index = pointer(await host.send(self, "firstIndex"));
      index !== NOT_FOUND;
      index = pointer(await host.send(self, "indexGreaterThanIndex:", [index]))
    ) {
      const [start = 0, length = 0] = ranges.slice(-RANGE_WORDS);
      if (ranges.length && start + length === index) ranges[ranges.length - 1] = length + 1;
      else ranges.push(index, 1);
    }
    await writer.plain(RANGES_KEY, ranges);
  },
  async decode(self, reader) {
    const { host } = reader;
    const ranges = wholeNumbers(await reader.plain(RANGES_KEY));
    const mutable = pointer(await host.send(host.classNamed("NSMutableIndexSet"), "indexSet"));
    for (let at = 0; at < ranges.length; at += RANGE_WORDS)
      await host.send(mutable, "addIndexesInRange:", [ranges[at] ?? 0, ranges[at + 1] ?? 0]);
    return pointer(await host.send(self, "initWithIndexSet:", [mutable]));
  },
};

const Attributed = { Text: "NSString", Attributes: "NSAttributes", Runs: "NSRunLengths" } as const;
/** An attributed string is its text, the attributes of every run and how long each run is. */
const attributedString: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    await writer.property(self, "string", "object", Attributed.Text);
    const length = await count(host, self, "length");
    const lengths: number[] = [],
      attributes: number[] = [];
    for (let at = 0; at < length;) {
      const { value, end } = await host.attributes(self, at);
      attributes.push(value);
      lengths.push(end - at);
      at = end;
    }
    await writer.object(Attributed.Attributes, host.array(attributes));
    await writer.plain(Attributed.Runs, lengths);
  },
  async decode(self, reader) {
    const { host } = reader;
    const text = await reader.object(Attributed.Text);
    const attributes = await reader.object(Attributed.Attributes);
    const cls = host.classNamed("NSMutableAttributedString");
    const made = pointer(await host.send(cls, "alloc"));
    const mutable = host.autorelease(pointer(await host.send(made, "initWithString:", [text])));
    let at = 0;
    for (const [run, length] of wholeNumbers(await reader.plain(Attributed.Runs)).entries()) {
      const values = await host.send(attributes, "objectAtIndex:", [run]);
      await host.send(mutable, "setAttributes:range:", [pointer(values), at, length]);
      at += length;
    }
    return pointer(await host.send(self, "initWithAttributedString:", [mutable]));
  },
};

/** NSCoding for the collections and strings that keyed archives do not have a layout of their own for. */
export function installCollectionCoding(host: CodingHost): void {
  installObjectCoding(host, "NSOrderedSet", orderedSet);
  installObjectCoding(host, "NSCountedSet", countedSet);
  installObjectCoding(host, "NSIndexPath", indexPath);
  installObjectCoding(host, "NSIndexSet", indexSet);
  installObjectCoding(host, "NSAttributedString", attributedString);
}
