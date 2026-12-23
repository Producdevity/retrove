import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { parseAacConfig } from "../codecs/aac-config";
import { AAC, MP3, MPEG_FORMATS } from "../codecs/mpeg-decoder";
import {
  ASBD_BYTES,
  bytesView,
  FORMAT_ITEM_BYTES,
  formatList,
  formatListItem,
  LINEAR_PCM,
  readDescription,
  streamDescription,
  tag,
  u32,
} from "../files/audio-file-format";
import type { StreamFormat } from "../files/audio-file-format";
import { aacFormats } from "../files/packets/packet-record";
import { ID3_HEADER_BYTES, id3Bytes } from "../files/stream/stream-header";
import type { AudioFileImport } from "../files/types";
import { AudioFileError, audioStatus } from "../files/types";
import {
  bitmapOf,
  describedLayout,
  labelsOfBitmap,
  labelsOfTag,
  readLayout,
  tagOf,
} from "./channel-layouts";
import packetFormats from "./packet-formats.json";

const Status = {
  UnsupportedProperty: tag("prop"),
  BadPropertySize: tag("!siz"),
  BadSpecifierSize: tag("!spc"),
  UnsupportedFormat: tag("fmt?"),
  UnknownFormat: tag("!fmt"),
} as const;
const Argument = { Id: 0, SpecifierSize: 1, Specifier: 2, Size: 3, Data: 4 } as const;
const WORD_BYTES = 4;
const BITS_PER_BYTE = 8;
const PACKED = 8;
const IMA4 = tag("ima4");
/** Below this rate an MPEG layer III frame holds half as many samples. */
const MPEG1_MIN_RATE = 32000;
const HALF = 2;
/** The magic cookie of an AudioFormatInfo, after its description. */
const Cookie = { Pointer: 40, Size: 44, InfoBytes: 48 } as const;
/** kAudioDecoderComponentType and kAppleSoftwareAudioCodecManufacturer. */
const Codec = { Decoder: tag("adec"), Software: tag("appl") } as const;
const PLAYABLE: readonly number[] = [LINEAR_PCM, IMA4, ...MPEG_FORMATS];

type Read = (pointer: number, bytes: number) => Uint8Array;
type Property = (specifier: Uint8Array, value: () => Uint8Array, read: Read) => Uint8Array;

const fail = (status: number): never => {
  throw new AudioFileError(status);
};
function known<Value>(value: Value | undefined): Value {
  return value ?? fail(Status.UnknownFormat);
}
function word(bytes: Uint8Array): number {
  return bytes.length < WORD_BYTES
    ? fail(Status.BadSpecifierSize)
    : bytesView(bytes).getUint32(0, true);
}
function description(bytes: Uint8Array): StreamFormat {
  return bytes.length < ASBD_BYTES ? fail(Status.BadSpecifierSize) : readDescription(bytes);
}
const packetFormat = (id: number) => packetFormats.find((format) => tag(format.id) === id);

/** Fills in what follows from the format ID, the rate and the channel count. */
function completed(format: StreamFormat): StreamFormat {
  if (format.format === LINEAR_PCM) {
    const frameBytes =
      format.frameBytes ||
      (format.flags & PACKED ? (format.bits / BITS_PER_BYTE) * format.channels : 0);
    return { ...format, frameBytes, packetFrames: 1, packetBytes: frameBytes };
  }
  const packet = packetFormat(format.format);
  if (!packet) return fail(Status.UnsupportedFormat);
  const half = format.format === MP3 && format.rate > 0 && format.rate < MPEG1_MIN_RATE;
  const packetBytes = packet.bytes * format.channels;
  return {
    ...format,
    packetFrames: half ? packet.frames / HALF : packet.frames,
    packetBytes,
    frameBytes: packet.frames === 1 ? packetBytes : 0,
    bits: packet.bits,
  };
}

/** Whether packets of a format differ in size, so that they need packet descriptions. */
function variable(specifier: Uint8Array): Uint8Array {
  const { format } = description(specifier);
  if (format === LINEAR_PCM) return u32(0);
  return u32(known(packetFormat(format)).bytes ? 0 : 1);
}

/** The index of the first AudioFormatListItem that an audio queue here can play. */
function firstPlayable(list: Uint8Array): Uint8Array {
  if (!list.length || list.length % FORMAT_ITEM_BYTES) fail(Status.BadSpecifierSize);
  for (let at = 0; at < list.length; at += FORMAT_ITEM_BYTES) {
    const { format } = readDescription(list.subarray(at));
    if (PLAYABLE.includes(format)) return u32(at / FORMAT_ITEM_BYTES);
  }
  return fail(Status.UnsupportedFormat);
}

const words = (values: readonly number[]): Uint8Array =>
  Uint8Array.from(values.flatMap((value) => [...u32(value)]));

/** The empty list of encoders for the format ID in `specifier`. */
function noCodecs(specifier: Uint8Array): Uint8Array {
  word(specifier);
  return new Uint8Array();
}
/** An AudioClassDescription for each decoder of the format ID in `specifier`. */
function decoders(specifier: Uint8Array): Uint8Array {
  const id = word(specifier);
  return words(id === IMA4 || MPEG_FORMATS.includes(id) ? [Codec.Decoder, id, Codec.Software] : []);
}

/** What a stream can be decoded to, best first; its magic cookie may tell more than its format. */
function streamFormats(specifier: Uint8Array, _: () => Uint8Array, read: Read): Uint8Array {
  const format = description(specifier);
  if (format.format === AAC && specifier.length >= Cookie.InfoBytes) {
    const view = bytesView(specifier),
      size = view.getUint32(Cookie.Size, true),
      config = size ? parseAacConfig(read(view.getUint32(Cookie.Pointer, true), size)) : null;
    if (config) return formatList(aacFormats(config));
  }
  return formatListItem(completed(format));
}

const layoutOf = (specifier: Uint8Array) => readLayout(specifier) ?? fail(Status.BadSpecifierSize);

const PROPERTIES: ReadonlyMap<number, Property> = new Map(
  Object.entries({
    fmti: (_, value) => streamDescription(completed(description(value()))),
    flst: streamFormats,
    fvbr: variable,
    fexf: variable,
    cryp: (specifier) => {
      const id = word(specifier);
      if (id !== LINEAR_PCM) known(packetFormat(id));
      return u32(0);
    },
    acif: () => words([LINEAR_PCM, ...MPEG_FORMATS]),
    // AudioConverter here has no encoders.
    acof: () => u32(LINEAR_PCM),
    aven: noCodecs,
    avde: decoders,
    fpfl: firstPlayable,
    nchm: (specifier) => u32(layoutOf(specifier).channels),
    cmpl: (specifier) => describedLayout(known(labelsOfTag(word(specifier)))),
    cmpb: (specifier) => describedLayout(labelsOfBitmap(word(specifier))),
    bmtg: (specifier) => u32(known(bitmapOf(known(labelsOfTag(word(specifier)))))),
    cmpt: (specifier) => {
      const layout = layoutOf(specifier);
      return u32(layout.tag ?? known(tagOf(layout.labels ?? [])));
    },
    id3s: (specifier) => {
      if (specifier.length < ID3_HEADER_BYTES) fail(Status.BadSpecifierSize);
      return u32(id3Bytes(specifier) || fail(Status.UnknownFormat));
    },
  } satisfies Record<string, Property>).map(([name, property]) => [tag(name), property]),
);

/** AudioFormatGetPropertyInfo and AudioFormatGetProperty. */
export function audioFormatImports(cpu: GuestMemory): Record<string, AudioFileImport> {
  function property(args: GuestArguments, info: boolean): number {
    const size = args(Argument.Size),
      output = info ? 0 : args(Argument.Data),
      specifier = args(Argument.Specifier),
      find = PROPERTIES.get(args(Argument.Id));
    if (!find) return Status.UnsupportedProperty;
    // Without an output buffer the caller only wants the size, which for "fmti" is fixed.
    const current = () => {
      if (!output) return blankPcm();
      if (read32(cpu, size) < ASBD_BYTES) fail(Status.BadPropertySize);
      return cpu.read(output, ASBD_BYTES);
    };
    try {
      const input = specifier
          ? cpu.read(specifier, args(Argument.SpecifierSize))
          : new Uint8Array(),
        value = find(input, current, (pointer, bytes) => cpu.read(pointer, bytes));
      if (output) {
        if (!size || read32(cpu, size) < value.length) return Status.BadPropertySize;
        cpu.write(output, value);
      }
      if (size) write32(cpu, size, value.length);
      return 0;
    } catch (error) {
      const status = audioStatus(error);
      if (status === undefined) throw error;
      return status;
    }
  }
  return {
    _AudioFormatGetPropertyInfo: (args) => property(args, true),
    _AudioFormatGetProperty: (args) => property(args, false),
  };
}

function blankPcm(): Uint8Array {
  const bytes = new Uint8Array(ASBD_BYTES);
  bytesView(bytes).setUint32(Float64Array.BYTES_PER_ELEMENT, LINEAR_PCM, true);
  return bytes;
}
