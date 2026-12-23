import { LINEAR_PCM, readDescription } from "../../../audio/files/audio-file-format";
import { AAC, MP3 } from "../../../audio/codecs/mpeg-decoder";
import { fourCode } from "../../media/formats/format-descriptions";
import type { FormatDescription } from "../../media/formats/format-descriptions";
import type { MediaParts } from "../../media/media-functions";
import type { SampleBuffer } from "../../media/samples/sample-buffers";
import { timingAt } from "../../media/samples/sample-timing";
import { AvError } from "../constants";
import { box } from "../container/writing/boxes";
import { TrackFile } from "../container/writing/movie-file";
import type { TrackShape } from "../container/writing/movie-file";
import { aacEntry, linearEntry, soundEntry } from "../container/writing/sound-entry";
import { TimedSamples } from "../container/writing/timed-samples";
import { MediaFailure } from "../element";
import { ticksAt } from "../timeline/timeline";
import type { InputSink, TrackLook } from "./sinks";
import { visualEntry } from "./visual-entry";

const ATOMS = "SampleDescriptionExtensionAtoms";
const NOT_SYNC = "NotSync";
const MP3_CODE = ".mp3";
/** A clock on which the common frame rates have whole ticks. */
export const VIDEO_TIMESCALE = 90000;
const MOST_TICKS = 1_000_000;

const unusable = (): MediaFailure =>
  new MediaFailure(AvError.InvalidSourceMedia, "The samples cannot be written as they are");

const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;
function atomBoxes(atoms: unknown): Uint8Array[] {
  if (typeof atoms !== "object" || atoms === null) return [];
  return Object.entries(atoms).flatMap(([name, value]: [string, unknown]) =>
    (Array.isArray(value) ? value : [value]).filter(isBytes).map((body) => box(name, body)),
  );
}

/** Samples that go into the file as the app gives them. */
export class PacketSink implements InputSink {
  readonly ready = true;
  samples: TimedSamples | undefined;
  readonly #descriptions = new Map<number, number>();
  constructor(
    private readonly media: MediaParts,
    private readonly look: TrackLook,
  ) {}

  async append(buffer: SampleBuffer): Promise<void> {
    const { blocks, formats } = this.media,
      format = formats.get(buffer.format),
      bytes = buffer.data && blocks.read(buffer.data, 0, blocks.length(buffer.data));
    if (!format || !bytes) throw unusable();
    const samples = (this.samples ??= new TimedSamples(new TrackFile(this.#shape(format, buffer)))),
      description = this.#describe(samples, buffer.format, format);
    if (this.#linear(format)) this.#add(samples, buffer, description, bytes, buffer.count);
    else {
      const keys = this.#keys(buffer);
      let at = 0;
      for (let index = 0; index < buffer.count; index++) {
        const size = buffer.sizes[index] ?? buffer.sizes[0] ?? bytes.length,
          timing = timingAt(buffer, index);
        if (!timing) throw unusable();
        samples.add({
          data: new Blob([Uint8Array.from(bytes.subarray(at, at + size))]),
          count: 1,
          presentation: timing.presentation,
          decode: timing.decode,
          duration: this.look.video
            ? undefined
            : ticksAt(timing.duration, samples.track.shape.timescale),
          key: keys[index] ?? true,
          description,
        });
        at += size;
      }
    }
  }
  finish = (): Promise<void> => Promise.resolve();
  close = (): void => undefined;

  #add(
    samples: TimedSamples,
    buffer: SampleBuffer,
    description: number,
    bytes: Uint8Array,
    count: number,
  ): void {
    const timing = timingAt(buffer, 0);
    if (!timing) throw unusable();
    samples.add({
      data: new Blob([Uint8Array.from(bytes)]),
      count,
      presentation: timing.presentation,
      duration: 1,
      key: true,
      description,
    });
  }
  #linear = ({ subType }: FormatDescription): boolean => subType === LINEAR_PCM;
  #shape(format: FormatDescription, buffer: SampleBuffer): TrackShape {
    const { look } = this;
    if (look.video) {
      const own = timingAt(buffer, 0)?.presentation.timescale ?? VIDEO_TIMESCALE,
        { width, height } = format;
      return {
        width,
        height,
        ...look.shape(),
        timescale: look.timescale || (own > MOST_TICKS ? VIDEO_TIMESCALE : own),
      };
    }
    const description = format.audio?.description;
    if (!description) throw unusable();
    return { ...look.shape(), timescale: Math.round(readDescription(description.bytes).rate) };
  }
  #describe(samples: TimedSamples, pointer: number, format: FormatDescription): number {
    let known = this.#descriptions.get(pointer);
    if (known === undefined) {
      known = samples.track.describe(this.#entry(pointer, format));
      this.#descriptions.set(pointer, known);
    }
    return known;
  }
  #entry(pointer: number, { subType, width, height, audio }: FormatDescription): Uint8Array {
    const { formats, host } = this.media;
    if (this.look.video) {
      const atoms = formats.extension(pointer, ATOMS),
        boxes = atoms ? atomBoxes(host.foundation.plist(atoms)) : [];
      if (!boxes.length) throw unusable();
      return visualEntry(fourCode(subType), { width, height }, ...boxes);
    }
    if (!audio) throw unusable();
    const format = readDescription(audio.description.bytes);
    if (subType === LINEAR_PCM) return linearEntry(format);
    if (subType === AAC && audio.cookie) return aacEntry(format, audio.cookie.bytes);
    if (subType === MP3) return soundEntry(MP3_CODE, format);
    throw unusable();
  }
  /** Which samples other samples do not depend on. */
  #keys({ sampleAttachments }: SampleBuffer): boolean[] {
    const { host } = this.media;
    if (!sampleAttachments || !this.look.video) return [];
    return host
      .items(sampleAttachments)
      .map(
        (dictionary) =>
          !host
            .pairs(dictionary)
            .some(([key, value]) => host.text(key) === NOT_SYNC && !!host.foundation.unbox(value)),
      );
  }
}
