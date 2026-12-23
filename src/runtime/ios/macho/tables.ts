import { readCommands, type CommandState } from "./commands";
import { fixupStream, type FixupMode } from "./fixups";
import {
  ARM_CPU_TYPE,
  requireFormat,
  requireSupported,
  sub,
  SYMBOL_BYTES,
  view,
  word,
  type FileParts,
} from "./format";
import type { ImageTables } from "./image";
import type { Segment } from "./segment";
import { DysymtabField, readIndirect, RELOCATION_BYTES, SymtabField } from "./symbols";

const THIN_MAGIC = 0xfeedface;
export const HEADER_BYTES = 28;
const MH_EXECUTE = 2;
const COMMAND_HEADER_BYTES = 8;
const WORD_BYTES = 4;
const SUBTYPE_MASK = 0xffffff;
const HeaderField = {
  CpuType: 4,
  Subtype: 8,
  FileType: 12,
  Count: 16,
  Size: 20,
  Flags: 24,
} as const;
const DyldField = { Rebase: 8, Normal: 16, Weak: 24, Lazy: 32, Export: 40, Length: 4 } as const;
const TrieField = { Offset: 8, Size: 12 } as const;
const DYLD_STREAMS: readonly (readonly [FixupMode, number])[] = [
  ["rebase", DyldField.Rebase],
  ["normal", DyldField.Normal],
  ["lazy", DyldField.Lazy],
  ["weak", DyldField.Weak],
];

interface Header {
  readonly subtype: number;
  readonly count: number;
  readonly commandBytes: number;
  readonly flags: number;
}
/** Reads the header of an ARM executable, whose load commands follow it. */
export function readHeader(bytes: Uint8Array): Header {
  const d = view(sub(bytes, 0, HEADER_BYTES, "header")),
    u = (at: number) => word(d, at);
  requireSupported(
    u(0) === THIN_MAGIC &&
      u(HeaderField.CpuType) === ARM_CPU_TYPE &&
      u(HeaderField.FileType) === MH_EXECUTE,
    "expected 32-bit ARM executable",
  );
  return {
    subtype: u(HeaderField.Subtype) & SUBTYPE_MASK,
    count: u(HeaderField.Count),
    commandBytes: u(HeaderField.Size),
    flags: u(HeaderField.Flags),
  };
}

/** Reads the load commands of an executable that starts with `head`. */
export function readTables(
  file: Pick<FileParts, "length">,
  head: Uint8Array,
  bytes: Uint8Array,
): { image: ImageTables; flags: number; state: CommandState } {
  const { subtype, count, commandBytes, flags } = readHeader(head);
  const commands = sub(head, HEADER_BYTES, commandBytes, "load commands");
  requireFormat(count <= commands.length / COMMAND_HEADER_BYTES, "invalid load command count");
  const image: ImageTables = {
    ...{ bytes, segments: [], initializers: [], dylibs: [], imports: [], rebases: [] },
    subtype,
  };
  return { image, flags, state: readCommands(file, commands, count, image) };
}

/** The segment that maps the header, which exports are relative to. */
export function baseOf(segments: readonly Segment[]): Segment | undefined {
  return segments.find((seg) => seg.fileSize >= HEADER_BYTES && seg.fileOffset === 0);
}

type Range = readonly [at: number, size: number];
function dyldRange(dyld: DataView, at: number): Range {
  return [word(dyld, at), word(dyld, at + DyldField.Length)];
}
function trieRange({ trie, dyld }: CommandState): Range | undefined {
  if (trie) return [word(trie, TrieField.Offset), word(trie, TrieField.Size)];
  return dyld && dyldRange(dyld, DyldField.Export);
}
export function exportTrie(file: FileParts, state: CommandState): Uint8Array | undefined {
  const range = trieRange(state);
  return range && file.read(...range, "export trie");
}

/** Reads the imports, and the rebases, which are many, only if asked to. */
export function readBindings(
  file: FileParts,
  image: ImageTables,
  { dyld, sym, dysym }: CommandState,
  flags: number,
  rebases: boolean,
): void {
  if (!dyld) {
    readIndirect(file, image, sym, dysym, flags);
    return;
  }
  for (const [mode, at] of DYLD_STREAMS)
    if (rebases || mode !== "rebase")
      fixupStream(file.read(...dyldRange(dyld, at), "dyld stream"), image, mode);
}

/** The parts of the file that hold the imports and exports. */
export function linkRanges(state: CommandState): Range[] {
  const { dyld, sym, dysym } = state,
    trie = trieRange(state),
    ranges = trie ? [trie] : [];
  if (dyld)
    for (const at of [DyldField.Normal, DyldField.Lazy, DyldField.Weak])
      ranges.push(dyldRange(dyld, at));
  else if (sym && dysym)
    ranges.push(
      [word(sym, SymtabField.SymbolOffset), word(sym, SymtabField.SymbolCount) * SYMBOL_BYTES],
      [word(sym, SymtabField.StringOffset), word(sym, SymtabField.StringSize)],
      [
        word(dysym, DysymtabField.RelocationOffset),
        word(dysym, DysymtabField.RelocationCount) * RELOCATION_BYTES,
      ],
      [
        word(dysym, DysymtabField.IndirectOffset),
        word(dysym, DysymtabField.IndirectCount) * WORD_BYTES,
      ],
    );
  return ranges.filter(([, size]) => size > 0);
}
