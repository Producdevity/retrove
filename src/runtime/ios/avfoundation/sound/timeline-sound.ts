import { ConversionStream, supportedMix } from "../../../audio/converter/stream";
import type { SampleReader } from "../../../audio/files/sample-reader";
import { AvError } from "../constants";
import { MediaFailure } from "../element";
import { clip, endOf, ticksAt } from "../timeline/timeline";
import type { Part, Span, Timeline } from "../timeline/timeline";
import type { SoundMedia } from "./sound-media";

/** How many frames are asked of a file at once. */
const READ_FRAMES = 8192;

/** Sound frames of the output, counted from the start of the track. */
export interface FrameRange {
  readonly start: number;
  readonly end: number;
}
/** Every output channel gets the mean of all, for layouts without a better rule. */
function flatten(samples: Float32Array, from: number): Float64Array {
  const mixed = new Float64Array(samples.length / from);
  for (let frame = 0; frame < mixed.length; frame++) {
    let sum = 0;
    for (let channel = 0; channel < from; channel++) sum += samples[frame * from + channel] ?? 0;
    mixed[frame] = sum / from;
  }
  return mixed;
}

/** One part of a track, converted to the rate and channels of the output. */
class PartSound {
  #reader: SampleReader | undefined;
  readonly #stream: ConversionStream;
  readonly #flat: boolean;
  #position: number;
  constructor(
    private readonly media: SoundMedia,
    from: Span,
    readonly range: FrameRange,
    channels: number,
  ) {
    const { rate } = media,
      frames = range.end - range.start,
      wanted = ticksAt(endOf(from), rate) - ticksAt(from.start, rate);
    this.#position = ticksAt(from.start, rate);
    this.#flat = !supportedMix(media.channels, channels);
    this.#stream = new ConversionStream(
      wanted,
      frames,
      this.#flat ? 1 : media.channels,
      Math.min(channels, this.#flat ? 1 : channels),
    );
  }
  /** The next frames, with silence where the media has ended. */
  async read(count: number): Promise<Float64Array> {
    const stream = this.#stream;
    for (let missing = stream.missing(count); missing > 0; missing = stream.missing(count))
      stream.push(await this.#take(Math.min(READ_FRAMES, missing)));
    return stream.pull(count);
  }
  get outputChannels(): number {
    return this.#stream.outputChannels;
  }
  close(): void {
    this.#reader?.close();
    this.#reader = undefined;
  }
  async #take(count: number): Promise<Float64Array> {
    const { media } = this;
    this.#reader ??= await media.open();
    if (!this.#reader) throw new MediaFailure(AvError.DecodeFailed, "The sound cannot be decoded");
    const left = Math.max(0, Math.min(count, media.frames - this.#position)),
      samples = new Float32Array(count * media.channels);
    if (left) samples.set(await this.#reader.read(this.#position, left));
    this.#position += count;
    return this.#flat ? flatten(samples, media.channels) : Float64Array.from(samples);
  }
}

/** The sound of a track during a span, read in order at the rate and channels of the output. */
export class TimelineSound {
  readonly #parts: PartSound[];
  /** Where there is sound; parts that follow one another count as one. */
  readonly ranges: readonly FrameRange[];
  constructor(
    timeline: Timeline<SoundMedia>,
    span: Span,
    rate: number,
    private readonly channels: number,
  ) {
    const heard = (part: Part<SoundMedia>) => {
      const range = { start: ticksAt(part.to.start, rate), end: ticksAt(endOf(part.to), rate) };
      return part.media && range.end > range.start
        ? [new PartSound(part.media, part.from, range, channels)]
        : [];
    };
    this.#parts = clip(timeline, span).flatMap(heard);
    this.ranges = joined(this.#parts.map(({ range }) => range));
  }
  /** Interleaved frames from `start`, which only moves forward; silence between the parts. */
  async read(start: number, count: number): Promise<Float64Array> {
    const output = new Float64Array(count * this.channels);
    for (const part of [...this.#parts]) {
      const from = Math.max(start, part.range.start),
        to = Math.min(start + count, part.range.end);
      if (from < to) {
        const samples = await part.read(to - from);
        this.#place(output, samples, from - start, part.outputChannels);
      }
      if (part.range.end <= start + count) this.#drop(part);
    }
    return output;
  }
  close(): void {
    for (const part of this.#parts) part.close();
    this.#parts.length = 0;
  }
  #place(output: Float64Array, samples: Float64Array, at: number, from: number): void {
    const { channels } = this;
    if (from === channels) output.set(samples, at * channels);
    else
      for (let frame = 0; frame < samples.length / from; frame++)
        for (let channel = 0; channel < channels; channel++)
          output[(at + frame) * channels + channel] = samples[frame * from] ?? 0;
  }
  #drop(part: PartSound): void {
    part.close();
    this.#parts.splice(this.#parts.indexOf(part), 1);
  }
}

export function joined(ranges: readonly FrameRange[]): FrameRange[] {
  const result: FrameRange[] = [];
  for (const range of [...ranges].sort((left, right) => left.start - right.start)) {
    const last = result.at(-1);
    if (last && range.start <= last.end)
      result[result.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    else result.push(range);
  }
  return result;
}
