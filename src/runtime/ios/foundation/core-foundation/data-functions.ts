import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

const DATA = "NSData";
const NOT_FOUND = -1;
const Search = { Backwards: 1, Anchored: 2 } as const;
/** CFRange CFDataFind(CFDataRef, CFDataRef, CFRange, CFDataSearchFlags), its result in memory. */
const Find = { Result: 0, Data: 1, Wanted: 2, Location: 3, Length: 4, Flags: 5 } as const;

function matches(data: Uint8Array, at: number, wanted: Uint8Array): boolean {
  return wanted.every((byte, index) => data[at + index] === byte);
}
/** The first match inside the range in search order; the whole match has to lie inside. */
function find(
  data: Uint8Array,
  wanted: Uint8Array,
  location: number,
  length: number,
  flags: number,
): number {
  const last = location + Math.min(length, data.length - location) - wanted.length,
    backwards = Boolean(flags & Search.Backwards);
  if (!wanted.length || last < location) return NOT_FOUND;
  const first = backwards ? last : location;
  if (flags & Search.Anchored) return matches(data, first, wanted) ? first : NOT_FOUND;
  for (let at = first; at >= location && at <= last; at += backwards ? -1 : 1)
    if (matches(data, at, wanted)) return at;
  return NOT_FOUND;
}

/** The CFData functions that search bytes and take over buffers. */
export function dataFunctions(
  host: CoreFoundationHost,
  release: (allocator: number, pointer: number) => Promise<void>,
): Record<string, CoreFoundationFunction> {
  const word = async (data: number, selector: string) => Number(await host.send(data, selector));
  const bytes = async (data: number): Promise<Uint8Array> => {
    const length = await word(data, "length");
    return length ? host.cpu.read(await word(data, "bytes"), length).slice() : new Uint8Array(0);
  };
  const { Second, Third, Fourth } = Argument;
  /** Buffers whose data objects give them back through an allocator of the app's own. */
  const adopted = new Map<number, { readonly allocator: number; readonly buffer: number }>();
  const CLASS = "CFAdoptedData";
  host.hostClass(CLASS, DATA);
  host.method(CLASS, false, "dealloc", async (self) => {
    const buffer = adopted.get(self);
    adopted.delete(self);
    host.destroy(self);
    if (!buffer) return;
    await release(buffer.allocator, buffer.buffer);
    if (buffer.allocator) await host.release(buffer.allocator);
  });
  return {
    _CFDataFind: async (a) => {
      const wanted = await bytes(a(Find.Wanted)),
        at = find(
          await bytes(a(Find.Data)),
          wanted,
          a(Find.Location),
          a(Find.Length),
          a(Find.Flags),
        );
      host.write(a(Find.Result), at >>> 0);
      host.write(a(Find.Result) + WORD_BYTES, at < 0 ? 0 : wanted.length);
    },
    _CFDataCreateWithBytesNoCopy: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const data = host.alloc(classPointer(host, CLASS));
      await host.send(data, "initWithBytesNoCopy:length:freeWhenDone:", [a(Second), a(Third), 0]);
      const allocator = a(Fourth);
      adopted.set(data, { allocator: allocator && host.retain(allocator), buffer: a(Second) });
      return data;
    },
  };
}
