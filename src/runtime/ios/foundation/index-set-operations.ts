import { Argument, type FoundationHost, type HostMethod } from "../objc/host";
import { IndexClass, NOT_FOUND } from "./index-paths";

const HEX_RADIX = 16;
export interface IndexSetAccess {
  get: (self: number) => Set<number>;
  sorted: (self: number) => number[];
  has: (self: number) => boolean;
}

/** Ranges of consecutive members, as NSIndexSet describes them. */
export function consecutiveRanges(sorted: readonly number[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const index of sorted) {
    const last = ranges.at(-1);
    if (last && last[0] + last[1] === index) last[1]++;
    else ranges.push([index, 1]);
  }
  return ranges;
}
function inRange(values: readonly number[], location: number, length: number): number[] {
  return values.filter((value) => value >= location && value - location < length);
}
function describe(self: number, sorted: readonly number[]): string {
  const ranges = consecutiveRanges(sorted);
  const text = ranges
    .map(([start, length]) => (length === 1 ? `${start}` : `${start}-${start + length - 1}`))
    .join(" ");
  return `<NSIndexSet: 0x${self.toString(HEX_RADIX)}>[number of indexes: ${sorted.length} (in ${ranges.length} ranges), indexes: (${text})]`;
}

function installQueries(host: FoundationHost, { get, sorted, has }: IndexSetAccess): void {
  const method = (selector: string, body: HostMethod) =>
    host.method(IndexClass.Set, false, selector, body);
  method("containsIndexes:", (self, args) =>
    Number([...get(args(Argument.First))].every((value) => get(self).has(value))),
  );
  method("containsIndexesInRange:", (self, args) => {
    const [location, length] = [args(Argument.First), args(Argument.Second)];
    for (let offset = 0; offset < length; offset++) if (!get(self).has(location + offset)) return 0;
    return 1;
  });
  method("intersectsIndexesInRange:", (self, args) =>
    Number(inRange(sorted(self), args(Argument.First), args(Argument.Second)).length > 0),
  );
  method(
    "countOfIndexesInRange:",
    (self, args) => inRange(sorted(self), args(Argument.First), args(Argument.Second)).length,
  );
  method(
    "indexGreaterThanOrEqualToIndex:",
    (self, args) => sorted(self).find((value) => value >= args(Argument.First)) ?? NOT_FOUND,
  );
  method(
    "indexLessThanOrEqualToIndex:",
    (self, args) => sorted(self).findLast((value) => value <= args(Argument.First)) ?? NOT_FOUND,
  );
  method("isEqual:", (self, args) => {
    const other = args(Argument.First);
    return Number(has(other) && sorted(self).join() === sorted(other).join());
  });
  method("hash", (self) => sorted(self).length);
  method("description", (self) => host.autorelease(host.string(describe(self, sorted(self)))));
}

export function installIndexSetOperations(host: FoundationHost, access: IndexSetAccess): void {
  const { get, sorted } = access;
  installQueries(host, access);
  host.method(IndexClass.Set, false, "initWithIndexSet:", (self, args) => {
    const values = args(Argument.First) ? sorted(args(Argument.First)) : [];
    for (const value of values) get(self).add(value);
    return self;
  });
  const mutable = (selector: string, body: HostMethod) =>
    host.method(IndexClass.MutableSet, false, selector, body);
  mutable("addIndexes:", (self, args) => {
    for (const value of get(args(Argument.First))) get(self).add(value);
  });
  mutable("removeIndexes:", (self, args) => {
    for (const value of [...get(args(Argument.First))]) get(self).delete(value);
  });
  mutable("removeIndexesInRange:", (self, args) => {
    for (const value of inRange(sorted(self), args(Argument.First), args(Argument.Second)))
      get(self).delete(value);
  });
  mutable("shiftIndexesStartingAtIndex:by:", (self, args) => {
    const start = args(Argument.First),
      delta = args(Argument.Second) | 0;
    const members = sorted(self);
    const kept = members.filter((value) => value < start + Math.min(delta, 0));
    const moved = members.filter((value) => value >= start).map((value) => value + delta);
    get(self).clear();
    for (const value of [...kept, ...moved]) if (value >= 0) get(self).add(value);
  });
}
