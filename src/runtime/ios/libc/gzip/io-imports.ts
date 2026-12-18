import type { GuestArguments } from "../../objc/host";
import { asciiBytes } from "../byte-string";
import { formatDarwin } from "../format";
import type { GuestImport } from "../guest-imports";
import { readString } from "../../../memory/guest-memory";
import { BYTE_MASK, INT_MAX, ZCode } from "./codes";
import type { GzContext } from "./context";

const FAILED = -1;
const LENGTH_TEXT = "requested length does not fit in int";
const Slot = { File: 0, Buffer: 1, Length: 2, FormatArguments: 2 } as const;

export function ioImports({ cpu, table }: GzContext): Record<string, GuestImport> {
  const writeBytes = async (pointer: number, bytes: Uint8Array): Promise<number> => {
    const file = table.get(pointer);
    if (!file?.writer) return 0;
    return file.writer.write(bytes);
  };
  const read = async (pointer: number, count: number): Promise<Uint8Array | undefined> => {
    const file = table.get(pointer);
    return file?.reader?.read(count);
  };
  return {
    _gzread: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File)),
        length = a(Slot.Length);
      if (!file?.reader) return FAILED;
      if (length > INT_MAX) {
        file.reader.failure = { code: ZCode.StreamError, message: LENGTH_TEXT };
        return FAILED;
      }
      const bytes = await file.reader.read(length);
      if (!bytes) return FAILED;
      cpu.write(a(Slot.Buffer), bytes);
      return bytes.length;
    },
    _gzwrite: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File)),
        length = a(Slot.Length);
      if (!file?.writer) return 0;
      if (length > INT_MAX) {
        file.writer.failure = { code: ZCode.StreamError, message: LENGTH_TEXT };
        return 0;
      }
      return writeBytes(a(Slot.File), cpu.read(a(Slot.Buffer), length).slice());
    },
    _gzgets: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File)),
        buffer = a(Slot.Buffer),
        capacity = a(Slot.Length) | 0;
      if (!file?.reader || !buffer || capacity < 1) return 0;
      const line = await file.reader.readLine(capacity - 1);
      if (!line?.length) return 0;
      cpu.write(buffer, line);
      cpu.write(buffer + line.length, Uint8Array.of(0));
      return buffer;
    },
    _gzgetc: async (a: GuestArguments) => (await read(a(0), 1))?.[0] ?? FAILED,
    _gzungetc: async (a: GuestArguments) => {
      const file = table.get(a(1)),
        byte = a(0) | 0;
      return file?.reader && (await file.reader.unget(byte)) ? byte & BYTE_MASK : FAILED;
    },
    _gzputc: async (a: GuestArguments) => {
      const byte = a(1) & BYTE_MASK;
      return (await writeBytes(a(0), Uint8Array.of(byte))) === 1 ? byte : FAILED;
    },
    _gzputs: async (a: GuestArguments) => {
      const bytes = new TextEncoder().encode(readString(cpu, a(1)));
      const done = await writeBytes(a(0), bytes);
      return done === 0 && bytes.length ? FAILED : done;
    },
    _gzprintf: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File));
      if (!file?.writer) return 0;
      const text = formatDarwin(cpu, a(Slot.Buffer), (i) => a(Slot.FormatArguments + i));
      if (!text.length || text.length >= file.writer.size) return 0;
      return file.writer.write(asciiBytes(text));
    },
    _gzeof: (a: GuestArguments) => {
      return table.get(a(0))?.reader?.past ? 1 : 0;
    },
  };
}
