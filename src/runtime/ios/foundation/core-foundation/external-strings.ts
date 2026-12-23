import { StringField, StringFlags } from "../../objc/string-objects";
import { CFEncoding } from "../string-encodings";
import { allocatorDenied } from "./allocator";
import { encoded } from "./encoding";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

const { First, Second, Third, Fourth, Fifth } = Argument;
const CLASS = "CFExternalString";
const UTF16_UNIT = 2;

interface External {
  buffer: number;
  /** How many characters fit; a longer text moves out of the buffer. */
  capacity: number;
  readonly allocator: number;
  /** Whether the text still is in the buffer. */
  attached: boolean;
}

/** Mutable strings whose characters stay in a buffer of the app. */
export function externalStringFunctions(
  host: CoreFoundationHost,
  release: (allocator: number, pointer: number) => Promise<void>,
): Record<string, CoreFoundationFunction> {
  const externals = new Map<number, External>();
  host.hostClass(CLASS, "NSMutableString");
  host.method(CLASS, false, "dealloc", async (self) => {
    const external = externals.get(self);
    externals.delete(self);
    host.linkedText.follow(self, undefined);
    if (external && !allocatorDenied(host, external.allocator))
      await release(external.allocator, external.buffer);
    host.destroy(self);
  });
  /** Writes a changed text back to the buffer and has the string read from there again. */
  const settle = (self: number, external: External, text: string): void => {
    external.attached &&= text.length <= external.capacity;
    if (!external.attached) return;
    const bytes = encoded(text, CFEncoding.UTF16LE);
    if (bytes) host.cpu.write(external.buffer, bytes);
    host.write(self + StringField.Flags, StringFlags.UTF16);
    host.write(self + StringField.Data, external.buffer);
    host.write(self + StringField.Length, text.length);
  };
  const load = (self: number, external: External, length: number): void => {
    external.attached = true;
    host.makeUTF16(host.cpu.read(external.buffer, length * UTF16_UNIT).slice(), self);
  };
  return {
    _CFStringCreateMutableWithExternalCharactersNoCopy: (a) => {
      if (allocatorDenied(host, a(First))) return 0;
      const self = host.alloc(classPointer(host, CLASS));
      const external = {
        buffer: a(Second),
        capacity: a(Fourth),
        allocator: a(Fifth),
        attached: true,
      };
      externals.set(self, external);
      host.linkedText.follow(self, (text) => settle(self, external, text));
      load(self, external, a(Third));
      return self;
    },
    _CFStringSetExternalCharactersNoCopy: (a) => {
      const external = externals.get(a(First));
      if (!external) return;
      external.buffer = a(Second);
      external.capacity = a(Fourth);
      load(a(First), external, a(Third));
    },
  };
}
