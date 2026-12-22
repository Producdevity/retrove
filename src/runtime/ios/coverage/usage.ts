import { readCString, word, view } from "../macho/format";
import type { MachOImage } from "../macho/image";

const WORD_BYTES = 4;
const DATA_FLAGS = 3;
const ClassField = { Isa: 0, Data: 16 } as const;
const CategoryField = { InstanceMethods: 8, ClassMethods: 12 } as const;
const BASE_METHODS = 20;
const MethodList = { Count: 4, First: 8, EntryBytes: 12, MaxCount: 65_536 } as const;
const CLASS_SYMBOL = /^_OBJC_(?:(?:META)?CLASS|EHTYPE)_\$_(.+)$/u;
/** dyld binds this itself; no app calls it. */
const BINDER = "dyld_stub_binder";

export interface UsedSymbol {
  readonly name: string;
  readonly library: string | null;
  /** The app checks for it at run time, so it can be absent. */
  readonly optional: boolean;
}
/** The system API an executable refers to, by name. */
export interface ApiUsage {
  readonly libraries: readonly string[];
  readonly classes: readonly UsedSymbol[];
  readonly symbols: readonly UsedSymbol[];
  /** Selectors the app sends and does not implement itself. */
  readonly selectors: readonly string[];
}

/** Reads the file contents behind guest addresses. */
export function imageReader(image: MachOImage) {
  const data = view(image.bytes);
  const offset = (address: number): number => {
    for (const segment of image.segments) {
      const at = address - segment.address;
      if (at >= 0 && at < segment.fileSize) return segment.fileOffset + at;
    }
    throw new Error("Objective-C metadata points outside the executable.");
  };
  return {
    word: (address: number): number => word(data, offset(address)),
    text: (address: number): string => readCString(image.bytes, offset(address)).value,
  };
}

function objcSelectors(image: MachOImage): string[] {
  const { word: read, text } = imageReader(image);
  const pointers = (name: string): number[] =>
    image.segments
      .flatMap((segment) => segment.sections)
      .filter((section) => section.name === name)
      .flatMap((section) =>
        Array.from({ length: Math.floor(section.size / WORD_BYTES) }, (_, index) =>
          read(section.address + index * WORD_BYTES),
        ),
      );
  const own = new Set<string>();
  const methods = (list: number): void => {
    if (!list) return;
    const count = read(list + MethodList.Count);
    if (count > MethodList.MaxCount) throw new Error("Invalid Objective-C method list.");
    for (let index = 0; index < count; index++)
      own.add(text(read(list + MethodList.First + index * MethodList.EntryBytes)));
  };
  const classMethods = (pointer: number): void => {
    const data = (read(pointer + ClassField.Data) & ~DATA_FLAGS) >>> 0;
    methods(read(data + BASE_METHODS));
  };
  for (const pointer of pointers("__objc_classlist")) {
    classMethods(pointer);
    classMethods(read(pointer + ClassField.Isa));
  }
  for (const category of pointers("__objc_catlist")) {
    methods(read(category + CategoryField.InstanceMethods));
    methods(read(category + CategoryField.ClassMethods));
  }
  return [...new Set(pointers("__objc_selrefs").map(text))].filter((name) => !own.has(name)).sort();
}

export function apiUsage(image: MachOImage): ApiUsage {
  const classes = new Map<string, UsedSymbol>(),
    symbols = new Map<string, UsedSymbol>();
  for (const binding of image.imports) {
    // Weak C++ bindings override symbols the app already contains.
    if (binding.mode === "weak" || binding.name === BINDER) continue;
    const className = CLASS_SYMBOL.exec(binding.name)?.[1];
    const table = className === undefined ? symbols : classes,
      name = className ?? binding.name;
    table.set(name, {
      name,
      library: binding.library,
      optional: binding.weak && (table.get(name)?.optional ?? true),
    });
  }
  return {
    libraries: image.dylibs,
    classes: [...classes.values()],
    symbols: [...symbols.values()],
    selectors: objcSelectors(image),
  };
}
