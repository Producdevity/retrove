import type { MachOImage } from "../runtime/ios/macho/image";
import { SectionType } from "../runtime/ios/macho/segment";
import { imageReader, type ApiUsage } from "../runtime/ios/coverage/usage";
import { ENGINE_RULES, type Certainty, type EngineKind, type Trace } from "./engine-rules";
import { libraryLabel } from "./missing";

const WORD_BYTES = 4;
const DATA_FLAGS = 3;
const CLASS_DATA = 16;
const CLASS_NAME = 16;
const CODE_SECTION = "__text";
const ZERO_FILL: readonly number[] = [
  SectionType.ZeroFill,
  SectionType.GbZeroFill,
  SectionType.ThreadLocalZeroFill,
];

/** An engine or library found in a game, and the trace that shows it. */
export interface Detection {
  readonly name: string;
  readonly kind: EngineKind;
  readonly certainty: Certainty;
  readonly evidence: string;
}
/** What the rules look at. Without `image`, only files and imports are searched. */
export interface EngineTraces {
  readonly files: readonly string[];
  readonly usage?: ApiUsage;
  readonly image?: MachOImage;
}

function definedClasses(image: MachOImage): Set<string> {
  const read = imageReader(image),
    names = new Set<string>();
  for (const { name, address, size } of image.segments.flatMap(({ sections }) => sections)) {
    if (name !== "__objc_classlist") continue;
    for (let at = 0; at + WORD_BYTES <= size; at += WORD_BYTES) {
      const data = (read.word(read.word(address + at) + CLASS_DATA) & ~DATA_FLAGS) >>> 0;
      names.add(read.text(read.word(data + CLASS_NAME)));
    }
  }
  return names;
}
function textSearch(image: MachOImage): (text: string) => boolean {
  const { buffer, byteOffset } = image.bytes;
  const regions = image.segments
    .flatMap(({ sections }) => sections)
    .filter(({ name, type }) => name !== CODE_SECTION && !ZERO_FILL.includes(type))
    .map(({ fileOffset, size }) => Buffer.from(buffer, byteOffset + fileOffset, size));
  return (text) => regions.some((region) => region.includes(text));
}

function evidenceFinder({
  files,
  usage,
  image,
}: EngineTraces): (trace: Trace) => string | undefined {
  const defined = image ? definedClasses(image) : new Set<string>(),
    imported = new Set(usage?.classes.map(({ name }) => name)),
    linked = new Set(usage?.libraries.map(libraryLabel)),
    contains = image ? textSearch(image) : () => false;
  return (trace) => {
    if ("file" in trace) {
      const file = files.find((path) => trace.file.test(path));
      return file === undefined ? undefined : `file ${file}`;
    }
    if ("defines" in trace)
      return defined.has(trace.defines) ? `defines class ${trace.defines}` : undefined;
    if ("imports" in trace)
      return imported.has(trace.imports) ? `uses class ${trace.imports}` : undefined;
    if ("links" in trace) return linked.has(trace.links) ? `links ${trace.links}` : undefined;
    return contains(trace.text) ? `contains "${trace.text}"` : undefined;
  };
}

/** Recognises engines and libraries. Finding none does not mean that none is used. */
export function detectEngines(traces: EngineTraces): Detection[] {
  const find = evidenceFinder(traces),
    found = new Map<string, Detection>();
  for (const { name, kind, certainty, traces: candidates } of ENGINE_RULES) {
    if (found.has(name)) continue;
    for (const trace of candidates) {
      const evidence = find(trace);
      if (evidence === undefined) continue;
      found.set(name, { name, kind, certainty, evidence });
      break;
    }
  }
  return [...found.values()];
}
