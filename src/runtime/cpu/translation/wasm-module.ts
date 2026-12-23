import { Bytes } from "./wasm-bytes";
import type { Code } from "./wasm-code";
import type { ValueType } from "./wasm-opcodes";

const Preamble = { Magic: 0x6d736100, Version: 1 } as const;
const Section = {
  Type: 1,
  Import: 2,
  Function: 3,
  Table: 4,
  Export: 7,
  Element: 9,
  Code: 10,
} as const;
const ExternalKind = { Function: 0, Table: 1, Memory: 2, Global: 3 } as const;
const I32 = 0x7f;
const Immutable = 0x00;
const FunctionReference = 0x70;
const FunctionForm = 0x60;
/** Bytes of a small module besides its code. */
const MODULE_FRAME = 1024;
const Limits = { NoMaximum: 0x00, SharedWithMaximum: 0x03 } as const;
/** wasm32 memories hold at most 4 GiB of 64 KiB pages. */
const MAX_MEMORY_PAGES = 0x1_0000;

export interface FunctionType {
  readonly params: readonly ValueType[];
  readonly results: readonly ValueType[];
}

export interface ModuleFunction {
  readonly type: number;
  readonly code: Pick<Code, "encode">;
  readonly exportName?: string;
}

/**
 * Version of the import list and of how emitted code addresses the state block. Cached modules
 * from another version are translated again, never instantiated.
 */
export const ModuleFormat = 7;

interface ImportOptions {
  readonly types: readonly FunctionType[];
  readonly shared?: boolean | undefined;
  readonly host?: boolean | undefined;
}
const imported = (name: string): Bytes => new Bytes().name("env").name(name);

function emitHeader({ types, shared, host }: ImportOptions): Uint8Array {
  const out = new Bytes().word(Preamble.Magic).word(Preamble.Version);
  const forms = types.map((type) =>
    new Bytes()
      .byte(FunctionForm)
      .unsigned(type.params.length)
      .byte(...type.params)
      .unsigned(type.results.length)
      .byte(...type.results),
  );
  out.byte(Section.Type).sized(new Bytes().vector(forms));
  const memory = imported("memory").byte(ExternalKind.Memory);
  if (shared) memory.byte(Limits.SharedWithMaximum).unsigned(0).unsigned(MAX_MEMORY_PAGES);
  else memory.byte(Limits.NoMaximum).unsigned(0);
  const table = imported("table")
    .byte(ExternalKind.Table, FunctionReference, Limits.NoMaximum)
    .unsigned(0);
  const globals = ["arena", "labels", "state"].map((name) =>
    imported(name).byte(ExternalKind.Global, I32, Immutable),
  );
  const imports = [memory, table, ...globals];
  if (host) imports.push(imported("host").byte(ExternalKind.Function).unsigned(0));
  return out.byte(Section.Import).sized(new Bytes().vector(imports)).values;
}
/** Headers of the modules made so far, by their list of types and then by the other options. */
const headers = new WeakMap<readonly FunctionType[], Map<string, Uint8Array>>();

function moduleHeader(options: ImportOptions): Uint8Array {
  const made = headers.get(options.types) ?? new Map<string, Uint8Array>(),
    key = `${Boolean(options.shared)} ${Boolean(options.host)}`;
  headers.set(options.types, made);
  let header = made.get(key);
  if (!header) made.set(key, (header = emitHeader(options)));
  return header;
}

/**
 * Module importing `env.memory`, `env.table`, the immutable i32s `env.arena`, `env.labels` and
 * `env.state` and, with `host`, the function `env.host` of type 0 as function 0. A shared memory import must be declared shared with a maximum, and only matches a
 * shared memory, so modules are emitted for one kind of memory.
 */
export function module(
  options: ImportOptions & { readonly functions: readonly ModuleFunction[] },
): Uint8Array<ArrayBuffer> {
  const codes = options.functions.map((entry) => entry.code.encode());
  const out = new Bytes(codes.reduce((sum, code) => sum + code.length, MODULE_FRAME));
  out.append(moduleHeader(options));
  const section = (id: number, content: Bytes) => out.byte(id).sized(content);
  const first = options.host ? 1 : 0;
  const declarations = options.functions.map((entry) => new Bytes().unsigned(entry.type));
  section(Section.Function, new Bytes().vector(declarations));
  const exports = options.functions.flatMap((entry, index) =>
    entry.exportName
      ? [
          new Bytes()
            .name(entry.exportName)
            .byte(ExternalKind.Function)
            .unsigned(first + index),
        ]
      : [],
  );
  section(Section.Export, new Bytes().vector(exports));
  section(Section.Code, new Bytes().vector(codes));
  return out.values.slice();
}
