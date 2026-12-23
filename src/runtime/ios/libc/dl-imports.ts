import { readString, type GuestMemory, type Heap } from "../../memory/guest-memory";
import { after, type Eventually } from "./files/eventually";
import type { GuestImport } from "./guest-imports";

/** Whether a lookup starts with the symbols of the app or has only those of the system. */
export type SymbolScope = "app" | "system";
/** Finds the address of a C symbol, given with its leading underscore; set once linking is done. */
export interface SymbolResolver {
  resolve: ((name: string, scope: SymbolScope) => Eventually<number | undefined>) | undefined;
}

export const RTLD = {
  Next: -1,
  Default: -2,
  Self: -3,
  MainOnly: -5,
} as const;
const SYSTEM_PATH =
  /^\/(usr\/lib\/[^/]+\.dylib|System\/Library\/(Private)?Frameworks\/[^/]+\.framework\/.+)$/;
const SYSTEM_LIBRARY =
  /^(\/usr\/lib\/)?lib(System|c|m|dl|pthread|objc|z|c\+\+|c\+\+abi)[.\w-]*\.dylib$/;
/** The handles that are values of their own, with where each one looks. */
const SCOPES: ReadonlyMap<number, SymbolScope> = new Map<number, SymbolScope>([
  [RTLD.Next, "system"],
  [RTLD.Default, "app"],
  [RTLD.Self, "app"],
  [RTLD.MainOnly, "app"],
]);
const HANDLE_BYTES = 4;

function isSystemPath(path: string): boolean {
  return SYSTEM_PATH.test(path) || SYSTEM_LIBRARY.test(path);
}

/** dlopen, dlsym, dlclose and dlerror. All system libraries share one namespace, and the app has its own. */
export function dlImports(
  cpu: GuestMemory,
  heap: Pick<Heap, "alloc" | "string" | "zero">,
  symbols: SymbolResolver,
): Record<string, GuestImport> {
  const handles = new Map<number, SymbolScope>();
  const byPath = new Map<string, number>();
  let main = 0;
  let message: string | undefined;
  let messagePointer = 0;
  const fail = (text: string): number => {
    message = text;
    return 0;
  };
  const open = (path: string): number => {
    let handle = byPath.get(path);
    if (handle === undefined) {
      handle = heap.zero(HANDLE_BYTES);
      byPath.set(path, handle);
      handles.set(handle, path ? "system" : "app");
    }
    return handle;
  };
  return {
    _dlopen: (a) => {
      if (!a(0)) return (main ||= open(""));
      const path = readString(cpu, a(0));
      if (isSystemPath(path)) return open(path);
      return fail(`dlopen(${path}, ${a(1) | 0}): image not found`);
    },
    _dlopen_preflight: (a) => {
      const path = readString(cpu, a(0));
      if (isSystemPath(path)) return 1;
      return fail(`dlopen_preflight(${path}): image not found`);
    },
    _dlclose: (a) => (handles.has(a(0)) ? 0 : (fail("invalid handle"), -1)),
    _dlsym: (a) => {
      const handle = a(0) | 0;
      const scope = SCOPES.get(handle) ?? handles.get(a(0));
      if (!scope) return fail("invalid handle");
      const name = readString(cpu, a(1));
      return after(
        symbols.resolve?.(`_${name}`, scope),
        (address) => address ?? fail(`dlsym(${handle}, ${name}): symbol not found`),
      );
    },
    _dlerror: () => {
      if (message === undefined) return 0;
      messagePointer = heap.string(message);
      message = undefined;
      return messagePointer;
    },
  };
}
