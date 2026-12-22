import { exportAddress } from "./exports";
import { requireFormat, wholeFile } from "./format";
import type { ImageTables, MachOImage } from "./image";
import { selectSlice } from "./slice";
import { executable, isPageZero, Protection, SectionType, type Segment } from "./segment";
import { symbolLookup } from "./symbols";
import { baseOf, exportTrie, readBindings, readTables } from "./tables";

const WORD_BYTES = 4;
const MAX_INITIALIZERS = 262144;
const MAX_MAPPED_BYTES = 0x20000000;
const THUMB_ALIGNMENT = 2;

function layout(image: ImageTables, sorted: readonly Segment[]): Segment {
  const baseSegment = baseOf(sorted);
  requireFormat(baseSegment, "no mapped Mach-O header");
  let end = 0,
    mapped = 0;
  for (const seg of sorted) {
    requireFormat(seg.address >= end, "overlapping guest segments");
    end = seg.address + seg.size;
    if (!isPageZero(seg)) mapped += seg.size;
    for (const s of seg.sections) {
      if (s.type !== SectionType.ModInitFunctions) continue;
      requireFormat(
        s.address % WORD_BYTES === 0 &&
          s.size % WORD_BYTES === 0 &&
          image.initializers.length + s.size / WORD_BYTES <= MAX_INITIALIZERS,
        "invalid initializer table",
      );
      for (let p = 0; p < s.size; p += WORD_BYTES) image.initializers.push(s.address + p);
    }
  }
  requireFormat(mapped <= MAX_MAPPED_BYTES, "image exceeds the 512 MiB mapped image budget");
  return baseSegment;
}

function entryPoint(
  sorted: readonly Segment[],
  entryOffset: number | undefined,
  entryPC: number | undefined,
): Pick<MachOImage, "entry" | "entryKind"> {
  let entry: number | undefined, entryKind: MachOImage["entryKind"];
  if (entryOffset !== undefined) {
    requireFormat(entryPC === undefined, "ambiguous entry point");
    const code = entryOffset - (entryOffset % THUMB_ALIGNMENT);
    const seg = sorted.find(
      (s) =>
        s.protection & Protection.Execute &&
        code >= s.fileOffset &&
        code < s.fileOffset + s.fileSize,
    );
    requireFormat(seg, "entry outside executable segment");
    entry = seg.address + entryOffset - seg.fileOffset;
    entryKind = "main";
  } else {
    entry = entryPC;
    entryKind = "thread";
  }
  requireFormat(entry !== undefined && executable(sorted, entry), "invalid ARM entry point");
  return { entry, entryKind };
}

export function parseMachO(input: Uint8Array): MachOImage {
  const bytes = selectSlice(input),
    file = wholeFile(bytes),
    { image, flags, state } = readTables(file, bytes, bytes);
  const sorted = [...image.segments].sort((a, b) => a.address - b.address);
  const baseSegment = layout(image, sorted);
  const { entry, entryKind } = entryPoint(sorted, state.entryOffset, state.entryPC);
  readBindings(file, image, state, flags, true);
  const exportBytes = exportTrie(file, state);
  return {
    ...image,
    entry,
    entryKind,
    findExport: (name) => exportAddress(exportBytes, baseSegment.address, name),
    symbolAt: symbolLookup(file, image, state.sym),
  };
}
