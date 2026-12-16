import { write32, type GuestMemory, type Heap } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { GuestImport } from "./guest-imports";
import type { CallGuest } from "./system/types";

const THUMB_BIT = 1;
const NO_SLIDE = 0;
/** Dl_info: file name, file base, symbol name and symbol address. */
const DL_INFO_WORDS = 4;

export interface LoaderImage {
  readonly segments: readonly {
    readonly address: number;
    readonly size: number;
    readonly fileOffset?: number;
    readonly fileSize?: number;
  }[];
  symbolAt(address: number): { readonly name: string; readonly offset: number } | undefined;
}

/** dladdr and dyld's image list. The app executable is the only guest image, at index 0. */
export function dynamicLoaderImports(
  cpu: GuestMemory,
  heap: Pick<Heap, "string">,
  callGuest: CallGuest,
  image: LoaderImage | undefined,
  executablePath: string,
): Record<string, GuestImport> {
  const strings = new Map<string, number>();
  const string = (text: string): number => {
    let pointer = strings.get(text);
    if (pointer === undefined) {
      pointer = heap.string(text);
      strings.set(text, pointer);
    }
    return pointer;
  };
  const header = image?.segments.find(
    (segment) => segment.fileSize && segment.fileOffset === 0,
  )?.address;
  const isApp = (index: number): boolean => index === 0 && header !== undefined;
  const contains = (address: number): boolean =>
    !!image?.segments.some(
      (segment) =>
        segment.fileSize && address >= segment.address && address < segment.address + segment.size,
    );
  return {
    _dladdr: (a) => {
      const address = (a(0) & ~THUMB_BIT) >>> 0;
      if (header === undefined || !contains(address)) return 0;
      const symbol = image?.symbolAt(address);
      const info: readonly number[] = [
        string(executablePath),
        header,
        symbol ? string(symbol.name.replace(/^_/, "")) : 0,
        symbol ? address - symbol.offset : 0,
      ];
      for (let index = 0; index < DL_INFO_WORDS; index++)
        write32(cpu, a(1) + index * WORD_BYTES, info[index] ?? 0);
      return 1;
    },
    __dyld_image_count: () => Number(header !== undefined),
    __dyld_get_image_header: (a) => (isApp(a(0)) ? (header ?? 0) : 0),
    __dyld_get_image_name: (a) => (isApp(a(0)) ? string(executablePath) : 0),
    __dyld_register_func_for_add_image: async (a) => {
      if (header !== undefined) await callGuest(a(0), [header, NO_SLIDE]);
    },
  };
}
