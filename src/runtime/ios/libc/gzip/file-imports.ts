import { readString } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { Flush, MAX_BUFFER_BYTES, Whence, ZCode } from "./codes";
import type { GzContext } from "./context";
import { OpenFlags } from "./descriptors";
import { GzMode, parseMode, type ParsedMode } from "./mode";
import { GzReader } from "./reader";
import type { GzFile } from "./table";
import { GzWriter } from "./writer";

const FAILED = -1;
const MIN_BUFFER_BYTES = 2;
const Slot = { File: 0, Second: 1, Third: 2 } as const;

export function fileImports(context: GzContext): Record<string, GuestImport> {
  const { cpu, table, descriptors } = context;

  async function attach(fd: number, path: string, parsed: ParsedMode): Promise<number> {
    const start = Math.max(0, await descriptors.seek(fd, 0, Whence.Current));
    const file: GzFile =
      parsed.mode === GzMode.Read
        ? { fd, path, reader: new GzReader(descriptors.source(fd, start)) }
        : { fd, path, writer: new GzWriter(descriptors.sink(fd), parsed.level, parsed.strategy) };
    return table.add(file);
  }

  async function close(pointer: number, expect: "read" | "write" | undefined): Promise<number> {
    const file = table.get(pointer);
    if (!file || (expect === "read" && !file.reader) || (expect === "write" && !file.writer))
      return ZCode.StreamError;
    let result: number = ZCode.Ok;
    if (file.reader) {
      if (file.reader.failure?.code === ZCode.BufError) result = ZCode.BufError;
    } else if (file.writer) result = await file.writer.finish();
    if (!(await descriptors.close(file.fd))) result = ZCode.Errno;
    table.remove(pointer);
    return result;
  }

  const open = async (path: number, mode: number, fd: number | undefined) => {
    const parsed = parseMode(readString(cpu, mode));
    if (!parsed) return 0;
    const flags =
      parsed.mode === GzMode.Read
        ? OpenFlags.Read
        : parsed.mode === GzMode.Write
          ? OpenFlags.Write
          : OpenFlags.Append;
    const descriptor = fd ?? (await descriptors.open(path, flags));
    if (descriptor < 0) return 0;
    const name = fd === undefined ? readString(cpu, path) : `<fd:${fd}>`;
    const pointer = await attach(descriptor, name, parsed);
    if (!pointer && fd === undefined) await descriptors.close(descriptor);
    return pointer;
  };

  return {
    _gzopen: (a: GuestArguments) => open(a(Slot.File), a(Slot.Second), undefined),
    _gzdopen: (a: GuestArguments) =>
      (a(Slot.File) | 0) < 0 ? 0 : open(0, a(Slot.Second), a(Slot.File)),
    _gzclose: (a: GuestArguments) => close(a(0), undefined),
    _gzclose_r: (a: GuestArguments) => close(a(0), "read"),
    _gzclose_w: (a: GuestArguments) => close(a(0), "write"),
    _gzbuffer: (a: GuestArguments) => {
      const file = table.get(a(Slot.File)),
        size = Math.max(a(Slot.Second), MIN_BUFFER_BYTES);
      const engine = file?.reader ?? file?.writer;
      if (!engine || engine.started || size > MAX_BUFFER_BYTES) return FAILED;
      engine.size = size;
      return 0;
    },
    _gzerror: (a: GuestArguments) => {
      const file = table.get(a(Slot.File));
      if (!file) return 0;
      table.writeCode(a(Slot.Second), file);
      return table.message(file);
    },
    _gzclearerr: (a: GuestArguments) => {
      const file = table.get(a(0));
      file?.reader?.clear();
      file?.writer?.clear();
    },
    _gzflush: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File)),
        mode = a(Slot.Second) | 0;
      if (!file?.writer || mode < Flush.None || mode > Flush.Finish) return ZCode.StreamError;
      return file.writer.flush(mode);
    },
    _gzsetparams: (a: GuestArguments) => {
      const file = table.get(a(Slot.File));
      return file?.writer
        ? file.writer.setParams(a(Slot.Second) | 0, a(Slot.Third) | 0)
        : ZCode.StreamError;
    },
  };
}
