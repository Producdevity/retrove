import { WORD_BYTES } from "../../abi/scalars";
import { readDescription } from "../../../audio/files/audio-file-format";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import type { BlockBuffers } from "../blocks/block-buffers";
import { MediaType } from "../formats/format-descriptions";
import type { FormatDescriptions } from "../formats/format-descriptions";
import { matchesImage } from "../formats/image-format-functions";
import type { Images } from "../formats/image-format-functions";
import type { MediaHost } from "../objects/media-host";
import { timeArgument } from "../time/functions";
import { packetSamples } from "./audio-packets";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffers, Samples } from "./sample-buffers";
import { readTimings } from "./sample-timing";

const Word = { Allocator: 0, Data: 1, Ready: 2, MakeReady: 3, Context: 4, Format: 5 } as const;
const PlainWord = {
  Count: 6,
  TimingCount: 7,
  Timings: 8,
  SizeCount: 9,
  Sizes: 10,
  Result: 11,
} as const;
const AudioWord = { Count: 6, Presentation: 7, Packets: 13, Result: 14 } as const;
const ImageWord = { Timing: 6, Result: 7 } as const;

/** The objects that sample buffers are made of. */
export interface SampleParts {
  readonly samples: SampleBuffers;
  readonly blocks: BlockBuffers;
  readonly formats: FormatDescriptions;
  readonly images: Images;
}

/** Hands a new sample buffer to the caller, or the reason there is none. */
export function deliver(
  host: MediaHost,
  samples: SampleBuffers,
  allocator: number,
  result: number,
  made: Samples | number,
): number {
  if (typeof made === "number") return made;
  if (!result) return SampleStatus.RequiredParameterMissing;
  if (allocatorDenied(host, allocator)) return SampleStatus.AllocationFailed;
  host.write(result, samples.create(made));
  return SampleStatus.Ok;
}
/** Whether `entries` items can describe `count` samples. */
export const entriesFit = (entries: number, count: number): boolean =>
  entries === 0 || entries === 1 || entries === count;

const common = (a: Arguments) => ({
  format: a(Word.Format),
  ready: !!a(Word.Ready),
  makeReady: { target: a(Word.MakeReady), context: a(Word.Context) },
});

/** CMSampleBufferCreate and its variants for packets and images. */
export function creationFunctions(
  host: MediaHost,
  { samples, blocks, formats, images }: SampleParts,
): Record<string, CoreFoundationFunction> {
  const isUsable = (a: Arguments): boolean =>
    (!a(Word.Data) || blocks.exists(a(Word.Data))) &&
    (!a(Word.Format) || formats.get(a(Word.Format)) !== undefined);
  const plain = (a: Arguments): Samples | number => {
    const count = a(PlainWord.Count) | 0,
      [timings, sizes] = [a(PlainWord.TimingCount), a(PlainWord.SizeCount)];
    if (count < 0 || !entriesFit(timings, count) || !entriesFit(sizes, count))
      return SampleStatus.InvalidEntryCount;
    if (!isUsable(a) || (timings && !a(PlainWord.Timings)) || (sizes && !a(PlainWord.Sizes)))
      return SampleStatus.RequiredParameterMissing;
    return {
      ...common(a),
      data: a(Word.Data),
      image: 0,
      count,
      timings: readTimings(host, a(PlainWord.Timings), timings),
      sizes: Array.from({ length: sizes }, (_, index) =>
        host.read(a(PlainWord.Sizes) + index * WORD_BYTES),
      ),
    };
  };
  const audio = (a: Arguments): Samples | number => {
    const count = a(AudioWord.Count) | 0,
      description = formats.get(a(Word.Format))?.audio?.description;
    if (count < 0) return SampleStatus.InvalidEntryCount;
    if (!isUsable(a) || !a(Word.Format)) return SampleStatus.RequiredParameterMissing;
    if (!description) return SampleStatus.InvalidMediaFormat;
    const packets = packetSamples(host, readDescription(description.bytes), {
      count,
      presentation: timeArgument(a, AudioWord.Presentation),
      packets: a(AudioWord.Packets),
    });
    if (!packets) return SampleStatus.RequiredParameterMissing;
    return { ...common(a), ...packets, data: a(Word.Data), image: 0, count };
  };
  const image = async (a: Arguments): Promise<Samples | number> => {
    const [buffer, format, timing] = [a(Word.Data), a(Word.Format), a(ImageWord.Timing)];
    if (!images.pixels.get(buffer) || !format || !timing)
      return SampleStatus.RequiredParameterMissing;
    if (formats.get(format)?.mediaType !== MediaType.Video) return SampleStatus.InvalidMediaFormat;
    if (!(await matchesImage(formats, images, format, buffer)))
      return SampleStatus.InvalidMediaFormat;
    return {
      ...common(a),
      data: 0,
      image: buffer,
      count: 1,
      timings: readTimings(host, timing, 1),
      sizes: [],
    };
  };
  return {
    _CMSampleBufferCreate: (a) =>
      deliver(host, samples, a(Word.Allocator), a(PlainWord.Result), plain(a)),
    _CMAudioSampleBufferCreateWithPacketDescriptions: (a) =>
      deliver(host, samples, a(Word.Allocator), a(AudioWord.Result), audio(a)),
    _CMSampleBufferCreateForImageBuffer: async (a) =>
      deliver(host, samples, a(Word.Allocator), a(ImageWord.Result), await image(a)),
  };
}
