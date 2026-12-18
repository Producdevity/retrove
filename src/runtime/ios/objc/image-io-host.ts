import type { ImageIoHost } from "../../graphics/core-graphics/image-io/host";
import { DataField } from "../foundation/data";
import { isKind } from "./core";
import { constantString } from "./exported-data";
import type { Runtime } from "./objc";

/** The Foundation objects ImageIO reads options from and builds results out of. */
export function imageIoHost({
  core,
  frameworks,
}: Pick<Runtime, "core" | "frameworks">): ImageIoHost {
  const { memory, ownership, strings, data } = core;
  const { foundation: objects, cf, files } = frameworks;
  const dataBytes = (pointer: number): Uint8Array | undefined =>
    pointer && isKind(core, pointer, "NSData") ? data.contents(pointer).slice() : undefined;
  return {
    entries: (pointer) =>
      pointer && isKind(core, pointer, "NSDictionary")
        ? (cf.dictionaryEntries(pointer) ?? objects.archiveEntries(pointer)).flatMap(
            ([key, value]) =>
              isKind(core, key, "NSString") ? [[strings.text(key), value] as const] : [],
          )
        : [],
    value(pointer) {
      try {
        return objects.unbox(pointer);
      } catch {
        return undefined;
      }
    },
    dataBytes,
    appendData(pointer, bytes) {
      if (!ownership.owned.has(pointer) || !isKind(core, pointer, "NSMutableData")) return false;
      const old = memory.read(pointer + DataField.Length);
      data.resizeData(pointer, old + bytes.length);
      memory.writeBytes(memory.read(pointer + DataField.Bytes) + old, bytes);
      return true;
    },
    retain: (pointer) => void ownership.retain(pointer),
    release: (pointer) => void ownership.releaseFromHost(pointer),
    create: (value) => ownership.retain(objects.property(value)),
    constant: (text) => constantString(core, text),
    writeFile: (path, bytes) => files.writeArchive(strings.string(path), bytes),
  };
}
