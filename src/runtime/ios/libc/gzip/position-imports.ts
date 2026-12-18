import type { GuestArguments } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { Whence } from "./codes";
import type { GzContext } from "./context";

const FAILED = -1;
const Slot = { File: 0, Offset: 1, Whence: 2 } as const;

export function positionImports({ table, descriptors }: GzContext): Record<string, GuestImport> {
  return {
    _gzseek: async (a: GuestArguments) => {
      const file = table.get(a(Slot.File));
      const offset = a(Slot.Offset) | 0,
        whence = a(Slot.Whence);
      const moved = file?.reader
        ? await file.reader.seek(offset, whence)
        : file?.writer?.seek(offset, whence);
      return moved ?? FAILED;
    },
    _gztell: (a: GuestArguments) => {
      const file = table.get(a(0));
      return (file?.reader ?? file?.writer)?.tell ?? FAILED;
    },
    _gzrewind: async (a: GuestArguments) =>
      (await table.get(a(0))?.reader?.rewind()) ? 0 : FAILED,
    _gzoffset: async (a: GuestArguments) => {
      const file = table.get(a(0));
      if (!file) return FAILED;
      const offset = await descriptors.seek(file.fd, 0, Whence.Current);
      return offset === FAILED ? FAILED : offset - (file.reader?.buffered ?? 0);
    },
    _gzdirect: async (a: GuestArguments) => {
      const reader = table.get(a(0))?.reader;
      if (!reader) return 0;
      if (reader.unlooked) await reader.look();
      return reader.isDirect ? 1 : 0;
    },
  };
}
