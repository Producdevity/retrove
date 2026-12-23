import { readCStringBytes, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import type { GuestHeap, GuestImport } from "./guest-imports";

const MAX_PATH_BYTES = 1024;
const SLASH = "/";
const CURRENT = ".";
const decoder = new TextDecoder("latin1");

export function baseName(path: string): string {
  if (!path) return CURRENT;
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed) return SLASH;
  return trimmed.slice(trimmed.lastIndexOf(SLASH) + 1);
}

export function dirName(path: string): string {
  if (!path) return CURRENT;
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed) return SLASH;
  const slash = trimmed.lastIndexOf(SLASH);
  if (slash < 0) return CURRENT;
  const parent = trimmed.slice(0, slash).replace(/\/+$/, "");
  return parent || SLASH;
}

/** basename and dirname return a pointer to one buffer that the next call overwrites. */
export function pathNameImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "zero">,
  errno: ErrnoAddress,
): Record<string, GuestImport> {
  let buffer = 0;
  const publish = (name: string): number => {
    const bytes = new TextEncoder().encode(name + "\0");
    if (bytes.length > MAX_PATH_BYTES) {
      write32(cpu, errno(), Errno.NameTooLong);
      return 0;
    }
    buffer ||= heap.zero(MAX_PATH_BYTES);
    cpu.write(buffer, bytes);
    return buffer;
  };
  const path = (address: number): string =>
    address ? decoder.decode(readCStringBytes(cpu, address)) : "";
  return {
    _basename: (a) => publish(baseName(path(a(0)))),
    _dirname: (a) => publish(dirName(path(a(0)))),
  };
}
