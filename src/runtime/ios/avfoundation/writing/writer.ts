import { AudioFileError } from "../../../audio/files/types";
import { checkFormat } from "../../../audio/files/write/container";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { structureMethod } from "../../uikit/host";
import { AvError, AV_ERROR_DOMAIN, MediaType } from "../constants";
import type { ReadingContext } from "../reading/context";
import { timeArgument } from "../reading/guest-values";
import {
  INTERNAL_INCONSISTENCY,
  INVALID_ARGUMENT,
  releaseAll,
  replace,
} from "../reading/instances";
import { INVALID_TIME, writeTime } from "../time";
import { AacEncoder } from "./aac-encoder";
import { installAdaptors } from "./adaptor";
import { FILE_KINDS, isFileType } from "./file-types";
import type { FileKind } from "./file-types";
import { PictureEncoder } from "./picture-encoder";
import { inputFormat, installWriterInputs } from "./writer-input";
import { WriterStatus } from "./writer-state";
import type { InputFormat, WriterState } from "./writer-state";
import { Writers } from "./writers";

const WRITER = "AVAssetWriter";
const NO_TIME = { ...INVALID_TIME, epoch: 0n };

function installCreation({ host }: ReadingContext, { writers }: Writers): void {
  const create = async (self: number, args: GuestArguments): Promise<number> => {
    const [url, type, slot] = [args(0), args(1) ? host.text(args(1)) : "", args(Argument.Third)],
      method = "-[AVAssetWriter initWithURL:fileType:error:]",
      kind = FILE_KINDS.get(type);
    if (!url) throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} invalid parameter outputURL`);
    if (!isFileType(type))
      throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} Invalid file type ${type}`);
    if (!kind) {
      if (slot) host.write(slot, host.error(AvError.EncoderNotFound, AV_ERROR_DOMAIN));
      await host.release(self);
      return 0;
    }
    return writers.add(self, {
      url: host.retain(url),
      fileType: type,
      kind,
      inputs: [],
      groups: [],
      status: WriterStatus.Unknown,
      error: 0,
      metadata: 0,
      start: undefined,
      end: undefined,
      timescale: 0,
      fragment: NO_TIME,
      expected: NO_TIME,
      streamed: false,
    });
  };
  host.method(WRITER, false, "initWithURL:fileType:error:", create);
  host.method(WRITER, true, "assetWriterWithURL:fileType:error:", async (_, args) => {
    const made = await create(host.alloc(host.classNamed(WRITER)), args);
    return made && host.autorelease(made);
  });
}

/** Whether a file of a kind can hold what an input makes. */
function fits(kind: FileKind, mediaType: string, format: InputFormat): boolean {
  if (mediaType === MediaType.Video) return kind.video;
  if (mediaType !== MediaType.Audio) return false;
  if (kind.container) {
    if (format.kind !== "pcm") return false;
    try {
      checkFormat(kind.container, format.pcm.format);
      return true;
    } catch (error) {
      if (error instanceof AudioFileError) return false;
      throw error;
    }
  }
  return format.kind !== "pcm" || kind.pcm;
}
/** Whether the browser has an encoder for a format. */
async function encodes(format: InputFormat): Promise<boolean> {
  if (format.kind === "picture") return !!(await PictureEncoder.configuration(format.picture));
  if (format.kind === "aac") return !!(await AacEncoder.configuration(format.aac));
  return format.kind !== "unknown";
}

function installAdding(context: ReadingContext, running: Writers): void {
  const { host } = context,
    { writers, inputs, groups } = running;
  /** Why an input cannot be added, or undefined if it can. */
  const refusal = (self: number, pointer: number): string | undefined => {
    const { status, kind, inputs: present, fileType } = writers.get(self),
      input = inputs.find(pointer);
    if (!input) return "invalid parameter input";
    if (status !== WriterStatus.Unknown) return `Cannot call method when status is ${status}`;
    if (input.writer) return "The input was already added to a writer";
    if (kind.container && present.length) return `${fileType} files have one track`;
    return fits(kind, input.mediaType, input.format)
      ? undefined
      : `${fileType} files cannot hold such a track`;
  };
  const raise = (method: string, reason: string) => {
    throw new GuestRaise(INVALID_ARGUMENT, `*** -[AVAssetWriter ${method}] ${reason}`);
  };
  host.method(WRITER, false, "canAddInput:", (self, args) => Number(!refusal(self, args(0))));
  host.method(WRITER, false, "addInput:", (self, args) => {
    const input = args(Argument.First),
      reason = refusal(self, input);
    if (reason) raise("addInput:", reason);
    inputs.get(input).writer = self;
    writers.get(self).inputs.push(host.retain(input));
  });
  const groupRefusal = (self: number, pointer: number): string | undefined => {
    const { status, kind, inputs: present, groups: known } = writers.get(self),
      members = groups.find(pointer)?.inputs;
    if (!members) return "invalid parameter inputGroup";
    if (status !== WriterStatus.Unknown) return `Cannot call method when status is ${status}`;
    if (!kind.movie) return "The file type has no groups";
    const taken = known.flatMap((group) => groups.get(group).inputs),
      types = new Set(members.map((input) => inputs.find(input)?.mediaType));
    if (members.some((input) => !present.includes(input))) return "An input was not added";
    return types.size > 1 || members.some((input) => taken.includes(input))
      ? "The inputs cannot be alternatives of one another"
      : undefined;
  };
  host.method(WRITER, false, "canAddInputGroup:", (self, args) =>
    Number(!groupRefusal(self, args(Argument.First))),
  );
  host.method(WRITER, false, "addInputGroup:", (self, args) => {
    const reason = groupRefusal(self, args(Argument.First));
    if (reason) raise("addInputGroup:", reason);
    writers.get(self).groups.push(host.retain(args(Argument.First)));
  });
  host.method(WRITER, false, "canApplyOutputSettings:forMediaType:", async (self, args) => {
    const type = host.text(args(Argument.Second)),
      { kind } = writers.get(self);
    try {
      const format = inputFormat(context, type, args(Argument.First));
      return Number(fits(kind, type, format) && (await encodes(format)));
    } catch (error) {
      if (error instanceof GuestRaise) return 0;
      throw error;
    }
  });
}

function installProperties({ host }: ReadingContext, { writers }: Writers): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(WRITER, false, selector, implementation);
  const setter = (selector: string, store: (state: WriterState, args: GuestArguments) => void) =>
    method(selector, (self, args) => {
      const state = writers.get(self);
      if (state.status !== WriterStatus.Unknown)
        throw new GuestRaise(
          INTERNAL_INCONSISTENCY,
          `*** -[AVAssetWriter ${selector}] Cannot call method when status is ${state.status}`,
        );
      store(state, args);
    });
  method("outputURL", (self) => writers.get(self).url);
  method("outputFileType", (self) => host.constant(writers.get(self).fileType));
  method("status", (self) => writers.get(self).status);
  method("error", (self) => writers.get(self).error);
  method("inputs", (self) => host.array(writers.get(self).inputs));
  method("inputGroups", (self) => host.array(writers.get(self).groups));
  method("availableMediaTypes", (self) =>
    host.array(
      [...(writers.get(self).kind.video ? [MediaType.Video] : []), MediaType.Audio].map((type) =>
        host.constant(type),
      ),
    ),
  );
  method("metadata", (self) => writers.get(self).metadata || host.array([]));
  method("setMetadata:", (self, args) => {
    const state = writers.get(self);
    return replace(host, state.metadata, args(0), (kept) => (state.metadata = kept));
  });
  method("movieTimeScale", (self) => writers.get(self).timescale);
  setter("setMovieTimeScale:", (state, args) => (state.timescale = Math.max(0, args(0) | 0)));
  method("shouldOptimizeForNetworkUse", (self) => Number(writers.get(self).streamed));
  setter("setShouldOptimizeForNetworkUse:", (state, args) => (state.streamed = !!args(0)));
  setter("setMovieFragmentInterval:", (state, args) => (state.fragment = timeArgument(args, 0)));
  setter("setOverallDurationHint:", (state, args) => (state.expected = timeArgument(args, 0)));
  for (const [getter, name] of [
    ["movieFragmentInterval", "fragment"],
    ["overallDurationHint", "expected"],
  ] as const)
    host.structure(
      WRITER,
      false,
      getter,
      structureMethod((self, _args, destination) =>
        writeTime(host, destination, writers.get(self)[name]),
      ),
    );
}

function installWriting({ host }: ReadingContext, running: Writers): void {
  const { writers } = running;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(WRITER, false, selector, implementation);
  method("startWriting", (self) => running.start(self));
  method("startSessionAtSourceTime:", (self, args) => {
    running.writing(self, "startSessionAtSourceTime:").start = timeArgument(args, 0);
  });
  method("endSessionAtSourceTime:", (self, args) => {
    running.writing(self, "endSessionAtSourceTime:").end = timeArgument(args, 0);
  });
  method("finishWriting", async (self) => {
    const state = running.writing(self, "finishWriting");
    await running.endInputs(self);
    await running.conclude(self, await running.store(self));
    return Number(state.status === WriterStatus.Completed);
  });
  method("finishWritingWithCompletionHandler:", async (self, args) => {
    const handler = args(Argument.First);
    running.writing(self, "finishWritingWithCompletionHandler:");
    const block = handler ? await host.copyBlock(handler) : 0;
    host.retain(self);
    await running.endInputs(self);
    void running.store(self).then((error) =>
      host.later(async () => {
        await running.conclude(self, error);
        if (block) {
          await host.background(block, []);
          await host.releaseBlock(block);
        }
        await host.release(self);
      }),
    );
  });
  method("cancelWriting", (self) => {
    const state = writers.get(self);
    if (state.status === WriterStatus.Unknown) running.writing(self, "cancelWriting");
    return running.cancel(self, state);
  });
  method("dealloc", async (self) => {
    const state = writers.find(self);
    if (state) {
      await running.cancel(self, state);
      for (const input of state.inputs) running.inputs.get(input).writer = 0;
      writers.take(self);
      const { inputs, groups, url, error, metadata } = state;
      await releaseAll(host, [...inputs, ...groups, url, error, metadata]);
    }
    host.destroy(self);
  });
}

/** AVAssetWriter and its inputs: media files from what an app makes. */
export function installWriters(context: ReadingContext): void {
  const running = new Writers(context);
  installCreation(context, running);
  installAdding(context, running);
  installProperties(context, running);
  installWriting(context, running);
  installWriterInputs(context, running);
  installAdaptors(context, running);
}
