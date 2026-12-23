import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { owned } from "../../toolbox/values";
import packetFormats from "../../format/packet-formats.json";
import {
  bytesView,
  LINEAR_PCM,
  streamDescription,
  tag,
  UNSUPPORTED_TYPE,
} from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import { fileStatus } from "../imports";
import { AudioFileError, AudioFileStatus } from "../types";
import { checkFormat } from "../write/container";
import { CONTAINERS } from "../write/imports";
import pcmBits from "../write/pcm-bits.json";
import fileTypes from "./file-types.json";

type FileType = (typeof fileTypes)[number];
type Names = "extensions" | "utis" | "mimes";

const BAD_PROPERTY = tag("pty?");
const BAD_SIZE = tag("!siz");
const UNSUPPORTED_FORMAT = tag("fmt?");
const WORD_BYTES = 4;
const BITS_PER_BYTE = 8;
const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8 } as const;
const TYPICAL_RATE = 44100;
const Argument = { Id: 0, SpecifierSize: 1, Specifier: 2, Size: 3, Data: 4 } as const;
const NAMED_LISTS: readonly (readonly [string, Names])[] = [
  ["fext", "extensions"],
  ["futi", "utis"],
  ["fmim", "mimes"],
];
const ALL_LISTS: readonly (readonly [string, Names])[] = [
  ["alxt", "extensions"],
  ["auti", "utis"],
  ["amim", "mimes"],
];
const SEARCHES: readonly (readonly [string, Names])[] = [
  ["text", "extensions"],
  ["tuti", "utis"],
  ["tmim", "mimes"],
];

/** A property's bytes; Core Foundation values are only made when the caller wants them. */
interface GlobalValue {
  readonly size: number;
  bytes(): Uint8Array | Promise<Uint8Array>;
}
type GlobalProperty = (specifier: DataView, host: ToolboxHost) => GlobalValue;

const words = (values: readonly number[]): Uint8Array =>
  new Uint8Array(Uint32Array.from(values).buffer);
const fixed = (bytes: Uint8Array): GlobalValue => ({ size: bytes.length, bytes: () => bytes });
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

function specifierWord(specifier: DataView, bytes = WORD_BYTES): number {
  if (specifier.byteLength !== bytes) throw new AudioFileError(BAD_SIZE);
  return specifier.getUint32(0, true);
}
function fileType(specifier: DataView, bytes = WORD_BYTES): FileType {
  const id = specifierWord(specifier, bytes),
    found = fileTypes.find((type) => tag(type.id) === id);
  if (!found) throw new AudioFileError(UNSUPPORTED_TYPE);
  return found;
}
const object = (make: () => Promise<number>): GlobalValue => ({
  size: WORD_BYTES,
  bytes: async () => words([await make()]),
});
async function strings(host: ToolboxHost, texts: readonly string[]): Promise<number> {
  const values: number[] = [];
  for (const text of texts) values.push(await owned.string(host, text));
  return owned.array(host, values);
}

function linearFormats(): StreamFormat[] {
  const shapes = [
    ...pcmBits.integer.map((bits) => ({ bits, kind: Flag.Signed })),
    ...pcmBits.integer.map((bits) => ({ bits, kind: 0 })),
    ...pcmBits.float.map((bits) => ({ bits, kind: Flag.Float })),
  ];
  return [Flag.BigEndian, 0].flatMap((order) =>
    shapes
      .filter(({ bits }) => !order || bits > BITS_PER_BYTE)
      .map(({ bits, kind }) => ({
        rate: TYPICAL_RATE,
        format: LINEAR_PCM,
        flags: Flag.Packed | order | kind,
        packetBytes: bits / BITS_PER_BYTE,
        packetFrames: 1,
        frameBytes: bits / BITS_PER_BYTE,
        channels: 1,
        bits,
      })),
  );
}
function fits(type: FileType, format: StreamFormat): boolean {
  const container = CONTAINERS.find((name) => name === type.id);
  if (!container) return false;
  try {
    checkFormat(container, format);
    return true;
  } catch {
    return false;
  }
}
/** The stream descriptions of one format in one file type, without a rate and channel count. */
function descriptions(specifier: DataView): GlobalValue {
  const type = fileType(specifier, WORD_BYTES + WORD_BYTES),
    id = specifier.getUint32(WORD_BYTES, true);
  if (!type.formats.some((name) => tag(name) === id)) throw new AudioFileError(UNSUPPORTED_FORMAT);
  const blank = { rate: 0, channels: 0, packetBytes: 0, frameBytes: 0 },
    packet = packetFormats.find((format) => tag(format.id) === id);
  const formats =
    id === LINEAR_PCM
      ? linearFormats()
          .filter((format) => fits(type, format))
          .map((format) => ({ ...format, ...blank }))
      : [{ ...blank, format: id, flags: 0, packetFrames: packet?.frames ?? 0, bits: 0 }];
  return fixed(Uint8Array.from(formats.flatMap((format) => [...streamDescription(format)])));
}

const typeIds = (types: readonly FileType[]): GlobalValue =>
  fixed(words(types.map((type) => tag(type.id))));
const codes = (types: readonly FileType[]): GlobalValue =>
  fixed(words(unique(types.flatMap((type) => type.codes)).map(tag)));

const PROPERTIES: ReadonlyMap<number, GlobalProperty> = new Map(
  Object.entries({
    afrf: () => typeIds(fileTypes),
    afwf: () => typeIds(fileTypes.filter((type) => type.writable)),
    ftnm: (specifier, host) => {
      const { name } = fileType(specifier);
      return object(() => owned.string(host, name));
    },
    fmid: (specifier) => fixed(words(fileType(specifier).formats.map(tag))),
    sdid: descriptions,
    ahfs: () => codes(fileTypes),
    fhfs: (specifier) => codes([fileType(specifier)]),
    thfs: (specifier) => {
      const code = specifierWord(specifier);
      return typeIds(fileTypes.filter((type) => type.codes.some((name) => tag(name) === code)));
    },
    ...Object.fromEntries(
      NAMED_LISTS.map(([id, list]): [string, GlobalProperty] => [
        id,
        (specifier, host) => {
          const names = fileType(specifier)[list];
          return object(() => strings(host, names));
        },
      ]),
    ),
    ...Object.fromEntries(
      ALL_LISTS.map(([id, list]): [string, GlobalProperty] => [
        id,
        (_, host) => object(() => strings(host, unique(fileTypes.flatMap((type) => type[list])))),
      ]),
    ),
    ...Object.fromEntries(
      SEARCHES.map(([id, list]): [string, GlobalProperty] => [
        id,
        (specifier, host) => {
          const wanted = host.text(specifierWord(specifier)).toLowerCase();
          return typeIds(fileTypes.filter((type) => type[list].includes(wanted)));
        },
      ]),
    ),
  } satisfies Record<string, GlobalProperty>).map(([id, property]) => [tag(id), property]),
);

async function globalInfo(host: ToolboxHost, args: GuestArguments, copy: boolean): Promise<void> {
  const { cpu } = host.runtime,
    [size, data] = [args(Argument.Size), args(Argument.Data)],
    property = PROPERTIES.get(args(Argument.Id));
  if (!size || (copy && !data)) throw new AudioFileError(AudioFileStatus.Parameter);
  if (!property) throw new AudioFileError(BAD_PROPERTY);
  const pointer = args(Argument.Specifier),
    specifier = pointer ? cpu.read(pointer, args(Argument.SpecifierSize)) : new Uint8Array(),
    value = property(bytesView(specifier), host);
  if (copy) {
    if (read32(cpu, size) < value.size) throw new AudioFileError(BAD_SIZE);
    cpu.write(data, await value.bytes());
  }
  write32(cpu, size, value.size);
}

/** What kinds of audio files this runtime reads and writes. */
export function audioFileInfo(host: ToolboxHost): ToolboxFunctions {
  return {
    _AudioFileGetGlobalInfoSize: (args) => fileStatus(globalInfo(host, args, false)),
    _AudioFileGetGlobalInfo: (args) => fileStatus(globalInfo(host, args, true)),
  };
}
