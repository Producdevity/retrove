import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import { QuartzTable, type TableMemory } from "./quartz-table";

interface FileProviderHost extends TableMemory {
  cString(pointer: number): string;
  /** The path of a file URL, or null when it names something else. */
  urlPath(url: number): Promise<string | null>;
  readFile(path: string): Promise<Uint8Array | undefined>;
  /** Bytes behind a CFData-backed provider. */
  dataBytes(provider: number): Uint8Array | undefined;
}
export interface FileProviders {
  readonly imports: Imports;
  readonly table: QuartzTable<Uint8Array>;
  /** The contents of any data provider, or undefined when `pointer` is not one. */
  bytes(pointer: number): Uint8Array | undefined;
}
/** CGDataProviders that read a whole file when created. */
export function fileProviders(host: FileProviderHost): FileProviders {
  const table = new QuartzTable<Uint8Array>(host);
  const open = async (path: string | null): Promise<number> => {
    const bytes = path ? await host.readFile(path) : undefined;
    return bytes ? table.add(bytes) : 0;
  };
  return {
    table,
    bytes: (pointer) => table.get(pointer) ?? host.dataBytes(pointer),
    imports: {
      _CGDataProviderCreateWithFilename: (args: GuestArguments) =>
        open(args(0) ? host.cString(args(0)) : null),
      _CGDataProviderCreateWithURL: async (args: GuestArguments) =>
        open(args(0) ? await host.urlPath(args(0)) : null),
    },
  };
}
