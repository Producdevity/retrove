import { AudioFileError } from "../../../audio/files/types";
import type { MediaParts } from "../../media/media-functions";
import { GuestRaise } from "../../objc/guest-raise";
import { AvError, AV_ERROR_DOMAIN, MediaType } from "../constants";
import { MovieFile } from "../container/writing/movie-file";
import type { TrackShape } from "../container/writing/movie-file";
import { MediaFailure } from "../element";
import { tagBoxes } from "../metadata/write-tags";
import type { ReadingContext } from "../reading/context";
import { Instances, INTERNAL_INCONSISTENCY } from "../reading/instances";
import { PacketSink, VIDEO_TIMESCALE } from "./packet-sink";
import { PictureSink, SoundFileTarget, SoundSink } from "./sinks";
import type { InputSink } from "./sinks";
import { WriterStatus } from "./writer-state";
import type { GroupState, InputState, WriterState } from "./writer-state";

const READY = "readyForMoreMediaData";
/** How soon an input asks again when a block left room. */
const ASK_AGAIN_MS = 10;

const codeOf = (error: unknown): number => {
  if (error instanceof MediaFailure) return error.code;
  if (error instanceof AudioFileError) return AvError.ExportFailed;
  throw error;
};

/** Runs the writers of an app: opens encoders, takes samples and stores the file. */
export class Writers {
  readonly writers = new Instances<WriterState>("AVAssetWriter");
  readonly inputs = new Instances<InputState>("AVAssetWriterInput");
  readonly groups = new Instances<GroupState>("AVAssetWriterInputGroup");
  readonly media: MediaParts;
  constructor(private readonly context: ReadingContext) {
    this.media = context.maker.media;
  }

  /** The state of a writer that is writing; raises as iOS does otherwise. */
  writing(self: number, method: string): WriterState {
    const state = this.writers.get(self);
    if (state.status !== WriterStatus.Writing)
      throw new GuestRaise(
        INTERNAL_INCONSISTENCY,
        `*** -[AVAssetWriter ${method}] Cannot call method when status is ${state.status}`,
      );
    return state;
  }

  async start(self: number): Promise<number> {
    const state = this.writers.get(self),
      { host } = this.context;
    if (state.status !== WriterStatus.Unknown)
      throw new GuestRaise(
        INTERNAL_INCONSISTENCY,
        `*** -[AVAssetWriter startWriting] Cannot call method when status is ${state.status}`,
      );
    await this.#status(self, state, WriterStatus.Writing);
    await this.#try(self, async () => {
      if (await host.files.exists(state.url))
        throw new MediaFailure(AvError.FileAlreadyExists, "There is a file at the URL");
      for (const input of state.inputs)
        this.inputs.get(input).sink = await this.#open(state, input);
    });
    for (const input of state.inputs) await this.refresh(input);
    return Number(this.#isWriting(state));
  }
  #isWriting = ({ status }: WriterState): boolean => status === WriterStatus.Writing;

  /** Hands samples to an input; false once its writer has failed. */
  async append(self: number, add: (sink: InputSink) => Promise<void>): Promise<number> {
    const input = this.inputs.get(self),
      added = input.order.then(async () => {
        const state = this.writers.find(input.writer),
          { sink } = input;
        if (!state || state.status !== WriterStatus.Writing || !sink) return undefined;
        await this.#try(input.writer, () => add(sink));
        return state;
      });
    input.order = added.catch(() => undefined);
    const state = await added;
    if (!state) return 0;
    // An observer may append as well, so it runs when the next samples can go in.
    await this.refresh(self);
    return Number(this.#isWriting(state));
  }
  async finishInput(self: number): Promise<void> {
    const input = this.inputs.get(self);
    if (input.finished) return;
    input.finished = true;
    await this.refresh(self);
    await this.#dropRequest(input);
  }

  /** Ends all inputs, after which the file can be made. */
  async endInputs(self: number): Promise<void> {
    for (const input of this.writers.get(self).inputs) await this.finishInput(input);
  }
  /** Makes and stores the file without running code of the app; resolves to what went wrong. */
  async store(self: number): Promise<unknown> {
    const state = this.writers.get(self),
      inputs = state.inputs.map((input) => this.inputs.get(input));
    try {
      for (const { order, sink } of inputs) {
        await order;
        await sink?.finish();
      }
      if (state.status !== WriterStatus.Writing) return undefined;
      const file = this.#file(state, inputs);
      await this.context.host.files.write(state.url, file).catch((error: unknown) => {
        throw new MediaFailure(AvError.Unknown, `The file cannot be stored: ${String(error)}`);
      });
      return undefined;
    } catch (error) {
      return error;
    }
  }
  /** Tells the app how writing ended. */
  async conclude(self: number, error: unknown): Promise<void> {
    const state = this.writers.get(self);
    if (error) await this.#fail(self, error);
    else if (state.status === WriterStatus.Writing)
      await this.#status(self, state, WriterStatus.Completed);
  }
  async cancel(self: number, state: WriterState): Promise<void> {
    if (state.status !== WriterStatus.Writing) return;
    await this.#status(self, state, WriterStatus.Cancelled);
    await this.#closeAll(state);
  }

  /** Brings `readyForMoreMediaData` up to date and tells observers and the app's block. */
  async refresh(self: number): Promise<void> {
    const input = this.inputs.find(self),
      state = input && this.writers.find(input.writer);
    if (!input || !state) return;
    const ready = state.status === WriterStatus.Writing && !input.finished && !!input.sink?.ready;
    if (ready !== input.ready)
      await this.context.host.changeValue(self, READY, () => (input.ready = ready));
    await this.ask(self);
  }
  /** Runs the block of an input that has room, again and again until the input is finished. */
  async ask(self: number): Promise<void> {
    const { host } = this.context,
      input = this.inputs.find(self),
      request = input?.request;
    if (!input?.ready || !request || request.running) return;
    request.running = true;
    host.retain(self);
    await host.enqueue(request.queue, request.block, [], async () => {
      request.running = false;
      if (input.request === request) setTimeout(() => this.#later(self), ASK_AGAIN_MS);
      await host.release(self);
    });
  }

  #later(self: number): void {
    this.context.host.later(() => this.refresh(self));
  }
  async #dropRequest(input: InputState): Promise<void> {
    const { host } = this.context,
      { request } = input;
    input.request = undefined;
    if (!request) return;
    await host.releaseBlock(request.block);
    if (request.queue) await host.releaseQueue(request.queue);
  }
  #shape(state: WriterState, input: number): Omit<TrackShape, "timescale"> {
    const { mediaType, transform, volume, language, enabled, size, extendedLanguage } =
        this.inputs.get(input),
      groups = state.groups.map((group) => this.groups.get(group)),
      group = groups.findIndex(({ inputs }) => inputs.includes(input)),
      preferred = groups[group]?.preferred ?? 0,
      sized = size.width && size.height ? size : {},
      video = mediaType === MediaType.Video;
    return {
      handler: video ? "vide" : "soun",
      transform,
      volume,
      language: language ?? extendedLanguage,
      enabled: enabled && (!preferred || preferred === input),
      group: group < 0 ? 0 : group + state.inputs.length + 1,
      ...(video ? sized : {}),
    };
  }
  async #open(state: WriterState, self: number): Promise<InputSink> {
    const { media } = this,
      { format, timescale, mediaType } = this.inputs.get(self),
      { kind } = state,
      shape = this.#shape(state, self),
      drained = () => this.#later(self);
    if (format.kind === "unknown")
      throw new MediaFailure(AvError.EncoderNotFound, "Nothing here encodes this format");
    if (kind.container) {
      if (format.kind !== "pcm")
        throw new MediaFailure(AvError.EncoderNotFound, "The file takes only uncompressed sound");
      return new SoundSink(media, new SoundFileTarget(kind.container, format.pcm), undefined);
    }
    if (format.kind === "picture") {
      const scaled = { ...shape, timescale: timescale || VIDEO_TIMESCALE };
      return PictureSink.open(media, format.picture, scaled, drained);
    }
    if (format.kind === "packets") {
      const video = mediaType === MediaType.Video;
      return new PacketSink(media, { video, timescale, shape: () => shape });
    }
    return SoundSink.open(media, format, shape, drained);
  }
  #file(state: WriterState, inputs: readonly InputState[]) {
    const { kind, start, end, timescale, streamed } = state,
      [first] = inputs;
    if (kind.container && first?.sink instanceof SoundSink) {
      const file = first.sink.file(kind.mime);
      if (file) return file;
    }
    const samples = inputs.flatMap(({ sink }) => (sink?.samples ? [sink.samples] : []));
    if (!start || !kind.movie || !samples.some(({ bytes }) => bytes))
      throw new MediaFailure(AvError.Unknown, "The app gave the writer no samples");
    const movie = new MovieFile(kind.movie, timescale || VIDEO_TIMESCALE);
    for (const track of samples) {
      track.finish({ start, end }, movie.timescale);
      movie.tracks.push(track.track);
    }
    movie.extra = tagBoxes(this.context.metadata.tags(state.metadata), kind.movie);
    return movie.finish(kind.mime, streamed);
  }
  async #closeAll(state: WriterState): Promise<void> {
    for (const pointer of state.inputs) {
      this.inputs.get(pointer).sink?.close();
      await this.finishInput(pointer);
    }
  }
  #status = (self: number, state: WriterState, status: number): Promise<void> =>
    this.context.host.changeValue(self, "status", () => (state.status = status));
  async #try(self: number, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      await this.#fail(self, error);
    }
  }
  /** Turns a failure of the media into the status and the error of the writer. */
  async #fail(self: number, error: unknown): Promise<void> {
    const state = this.writers.get(self),
      code = codeOf(error);
    if (state.status !== WriterStatus.Writing) return;
    const { host } = this.context;
    host.note("AVAssetWriter stopped", String(error));
    state.error = host.retain(host.error(code, AV_ERROR_DOMAIN));
    await this.#status(self, state, WriterStatus.Failed);
    await this.#closeAll(state);
  }
}
