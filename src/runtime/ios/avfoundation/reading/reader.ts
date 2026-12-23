import { AudioFileError } from "../../../audio/files/types";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { structureMethod } from "../../uikit/host";
import { AvError, AV_ERROR_DOMAIN } from "../constants";
import { MediaFailure } from "../element";
import { installCompositionOutput } from "../compositing/composition-output";
import { writeTimeRange } from "../time";
import { WHOLE } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import type { ReadingContext } from "./context";
import { spanArgument } from "./guest-values";
import { Instances, INTERNAL_INCONSISTENCY, INVALID_ARGUMENT, releaseAll } from "./instances";
import type { OutputState } from "./output-state";
import { installOutputs } from "./reader-outputs";
import type { SampleStream } from "./sample-stream";

const READER = "AVAssetReader";
/** AVAssetReaderStatus. */
const Status = { Unknown: 0, Reading: 1, Completed: 2, Failed: 3, Cancelled: 4 } as const;

interface ReaderState {
  readonly asset: number;
  readonly outputs: number[];
  span: Span;
  status: number;
  /** A retained NSError, or zero. */
  error: number;
}

/** Runs the readers: starts their outputs, takes samples and keeps the status. */
class Readers {
  readonly readers = new Instances<ReaderState>(READER);
  readonly outputs = new Instances<OutputState>("AVAssetReaderOutput");
  /** The streams that make a sample now, each for any number of threads. */
  readonly #reading: SampleStream[] = [];
  constructor(private readonly context: ReadingContext) {}

  async start(self: number): Promise<number> {
    const state = this.readers.get(self);
    if (state.status !== Status.Unknown)
      throw new GuestRaise(
        INTERNAL_INCONSISTENCY,
        "*** -[AVAssetReader startReading] cannot be called again after reading has already started",
      );
    state.status = Status.Reading;
    for (const output of this.#outputs(state)) {
      const opened = await this.#try(state, () => output.open(output, state.span));
      if (!opened) return 0;
      // Another thread can cancel the reader while the file is being opened.
      if (state.status !== Status.Reading) {
        await opened.close();
        return 0;
      }
      output.stream = opened;
    }
    if (!state.outputs.length) state.status = Status.Completed;
    return 1;
  }
  async next(output: OutputState, stream: SampleStream): Promise<number> {
    const state = this.readers.find(output.reader);
    if (!state || state.status !== Status.Reading) return 0;
    let buffer: number | undefined;
    this.#reading.push(stream);
    try {
      buffer = await this.#try(state, () => stream.next());
    } finally {
      this.#reading.splice(this.#reading.indexOf(stream), 1);
    }
    if (output.stream !== stream) await this.#close(stream);
    if (buffer) {
      if (output.stream === stream) return buffer;
      await this.context.host.release(buffer);
      return 0;
    }
    if (buffer === 0 && output.stream === stream) {
      await this.#end(output);
      if (state.status === Status.Reading && this.#outputs(state).every(({ ended }) => ended))
        state.status = Status.Completed;
    }
    return 0;
  }
  async cancel(state: ReaderState): Promise<void> {
    if (state.status === Status.Unknown || state.status === Status.Reading)
      state.status = Status.Cancelled;
    await this.#endAll(state);
  }
  async #endAll(state: ReaderState): Promise<void> {
    for (const output of this.#outputs(state)) await this.#end(output);
  }
  async #end(output: OutputState): Promise<void> {
    const { stream } = output;
    output.stream = undefined;
    output.ended = true;
    if (stream) await this.#close(stream);
  }
  /** Another thread that reads the stream closes it when it has its sample. */
  async #close(stream: SampleStream): Promise<void> {
    if (!this.#reading.includes(stream)) await stream.close();
  }
  #outputs(state: ReaderState): OutputState[] {
    return state.outputs.map((output) => this.outputs.get(output));
  }
  /** Turns a failure of the media into the status and error of the reader. */
  async #try<T>(state: ReaderState, action: () => Promise<T>): Promise<T | undefined> {
    try {
      return await action();
    } catch (error) {
      const code =
        error instanceof MediaFailure
          ? error.code
          : error instanceof AudioFileError
            ? AvError.DecodeFailed
            : undefined;
      if (code === undefined || !(error instanceof Error)) throw error;
      if (state.status !== Status.Reading) return undefined;
      const { host } = this.context;
      host.note("AVAssetReader stopped", error.message);
      state.status = Status.Failed;
      state.error = host.retain(host.error(code, AV_ERROR_DOMAIN));
      await this.#endAll(state);
      return undefined;
    }
  }
}

function installCreation(context: ReadingContext, { readers }: Readers): void {
  const { host, registry } = context;
  const create = async (self: number, args: GuestArguments): Promise<number> => {
    const [asset, slot] = [args(Argument.First), args(Argument.Second)],
      method = "-[AVAssetReader initWithAsset:error:]",
      state = registry.assets.get(asset);
    if (!state) throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} invalid parameter asset`);
    if (!(await state.source.isLocal()))
      throw new GuestRaise(
        INVALID_ARGUMENT,
        `*** ${method} Cannot initialize an instance of AVAssetReader with an asset at non-local ` +
          `URL '${await state.source.href()}'`,
      );
    const failure = await state.source.load().then(
      () => undefined,
      (error: unknown) => (error instanceof MediaFailure ? error.code : AvError.Unknown),
    );
    if (failure !== undefined) {
      if (slot) host.write(slot, host.error(failure, AV_ERROR_DOMAIN));
      await host.release(self);
      return 0;
    }
    return readers.add(self, {
      asset: host.retain(asset),
      outputs: [],
      span: WHOLE,
      status: Status.Unknown,
      error: 0,
    });
  };
  host.method(READER, false, "initWithAsset:error:", create);
  host.method(READER, true, "assetReaderWithAsset:error:", async (_, args) => {
    const made = await create(host.alloc(host.classNamed(READER)), args);
    return made && host.autorelease(made);
  });
}

function installAdding(context: ReadingContext, { readers, outputs }: Readers): void {
  const { host, registry } = context;
  /** Why an output cannot be added, or undefined if it can. */
  const refusal = (self: number, output: number): string | undefined => {
    const state = readers.get(self),
      added = outputs.find(output);
    if (!added) return "invalid parameter output";
    if (state.status !== Status.Unknown) return "cannot add an output after reading has started";
    if (added.reader) return "cannot add an output that was already added to a reader";
    const foreign = added.tracks.some((track) => registry.tracks.get(track)?.asset !== state.asset);
    return foreign ? "cannot add an output with a track of another asset" : undefined;
  };
  host.method(READER, false, "canAddOutput:", (self, args) =>
    Number(!refusal(self, args(Argument.First))),
  );
  host.method(READER, false, "addOutput:", (self, args) => {
    const output = args(Argument.First),
      reason = refusal(self, output);
    if (reason) throw new GuestRaise(INVALID_ARGUMENT, `*** -[AVAssetReader addOutput:] ${reason}`);
    outputs.get(output).reader = self;
    readers.get(self).outputs.push(host.retain(output));
  });
}

/** AVAssetReader and its outputs: the samples of local media, decoded or as they are. */
export function installReaders(context: ReadingContext): void {
  const { host } = context,
    running = new Readers(context),
    { readers, outputs } = running;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(READER, false, selector, implementation);
  installCreation(context, running);
  installAdding(context, running);
  installOutputs(context, outputs, (state, stream) => running.next(state, stream));
  installCompositionOutput(context, outputs);
  method("asset", (self) => readers.get(self).asset);
  method("status", (self) => readers.get(self).status);
  method("error", (self) => readers.get(self).error);
  method("outputs", (self) => host.array(readers.get(self).outputs));
  method("startReading", (self) => running.start(self));
  method("cancelReading", (self) => running.cancel(readers.get(self)));
  method("setTimeRange:", (self, args) => {
    const state = readers.get(self);
    if (state.status !== Status.Unknown)
      throw new GuestRaise(
        INTERNAL_INCONSISTENCY,
        "*** -[AVAssetReader setTimeRange:] cannot be called after reading has started",
      );
    state.span = spanArgument(args, Argument.First);
  });
  host.structure(
    READER,
    false,
    "timeRange",
    structureMethod((self, _args, destination) => {
      const { start, duration } = readers.get(self).span;
      writeTimeRange(host, destination, start, duration);
    }),
  );
  method("dealloc", async (self) => {
    const state = readers.find(self);
    if (state) {
      await running.cancel(state);
      for (const output of state.outputs) outputs.get(output).reader = 0;
      readers.take(self);
      await releaseAll(host, [...state.outputs, state.asset, state.error]);
    }
    host.destroy(self);
  });
}
