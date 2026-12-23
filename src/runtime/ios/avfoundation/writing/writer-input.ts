import { floatBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { structureMethod } from "../../uikit/host";
import { MediaType } from "../constants";
import type { ReadingContext } from "../reading/context";
import { floatArgument, transformArgument } from "../reading/guest-values";
import {
  INTERNAL_INCONSISTENCY,
  INVALID_ARGUMENT,
  releaseAll,
  replace,
} from "../reading/instances";
import { readPictureSettings } from "../settings/picture-settings";
import { readSoundSettings } from "../settings/sound-settings";
import { writeSize, writeTransform } from "../time";
import { IDENTITY_TRANSFORM } from "../track-probe";
import { WriterStatus } from "./writer-state";
import type { InputFormat, InputState } from "./writer-state";
import type { Writers } from "./writers";

const INPUT = "AVAssetWriterInput";
const UNDETERMINED = "und";

/** What settings ask for; raises for settings that lack something. */
export function inputFormat(
  { maker }: ReadingContext,
  mediaType: string,
  settings: number,
): InputFormat {
  if (!settings) return { kind: "packets" };
  const { host } = maker.media,
    read =
      mediaType === MediaType.Video
        ? readPictureSettings(host, settings)
        : mediaType === MediaType.Audio
          ? readSoundSettings(host, settings)
          : undefined;
  if (!read) return { kind: "unknown" };
  if ("key" in read)
    throw new GuestRaise(
      INVALID_ARGUMENT,
      `*** -[${INPUT} initWithMediaType:outputSettings:sourceFormatHint:] The output settings ` +
        `have no valid value for ${read.key}`,
    );
  return "kind" in read ? read : { kind: "picture", picture: read };
}

function installCreation(context: ReadingContext, { inputs }: Writers): void {
  const { host } = context;
  const create = (self: number, args: GuestArguments, hint: number): number => {
    const mediaType = host.text(args(Argument.First)),
      settings = args(Argument.Second),
      format = inputFormat(context, mediaType, settings);
    return inputs.add(self, {
      mediaType,
      format,
      settings: settings ? host.retain(settings) : 0,
      hint: hint ? host.retain(hint) : 0,
      metadata: 0,
      writer: 0,
      realTime: false,
      enabled: true,
      transform: IDENTITY_TRANSFORM,
      volume: 1,
      size: { width: 0, height: 0 },
      timescale: 0,
      language: undefined,
      extendedLanguage: undefined,
      ready: false,
      finished: false,
      sink: undefined,
      request: undefined,
      order: Promise.resolve(),
    });
  };
  const both = (initializer: string, factory: string, hint: (args: GuestArguments) => number) => {
    host.method(INPUT, false, initializer, (self, args) => create(self, args, hint(args)));
    host.method(INPUT, true, factory, (_, args) =>
      host.autorelease(create(host.alloc(host.classNamed(INPUT)), args, hint(args))),
    );
  };
  const none = () => 0;
  both("initWithMediaType:outputSettings:", "assetWriterInputWithMediaType:outputSettings:", none);
  both(
    "initWithMediaType:outputSettings:sourceFormatHint:",
    "assetWriterInputWithMediaType:outputSettings:sourceFormatHint:",
    (args) => args(Argument.Third),
  );
}

function installProperties({ host }: ReadingContext, { inputs }: Writers): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(INPUT, false, selector, implementation);
  const setter = (selector: string, store: (input: InputState, args: GuestArguments) => void) =>
    method(selector, (self, args) => {
      const input = inputs.get(self);
      if (input.sink)
        throw new GuestRaise(
          INTERNAL_INCONSISTENCY,
          `*** -[${INPUT} ${selector}] Cannot call method after the writer has started`,
        );
      store(input, args);
    });
  const tag = (value: string | undefined) => (value === undefined ? 0 : host.string(value));
  method("mediaType", (self) => host.constant(inputs.get(self).mediaType));
  method("outputSettings", (self) => inputs.get(self).settings);
  method("sourceFormatHint", (self) => inputs.get(self).hint);
  method("expectsMediaDataInRealTime", (self) => Number(inputs.get(self).realTime));
  setter("setExpectsMediaDataInRealTime:", (input, args) => (input.realTime = !!args(0)));
  method("marksOutputTrackAsEnabled", (self) => Number(inputs.get(self).enabled));
  setter("setMarksOutputTrackAsEnabled:", (input, args) => (input.enabled = !!args(0)));
  method("mediaTimeScale", (self) => inputs.get(self).timescale);
  setter("setMediaTimeScale:", (input, args) => (input.timescale = Math.max(0, args(0) | 0)));
  method("preferredVolume", (self) => floatBits(inputs.get(self).volume));
  setter("setPreferredVolume:", (input, args) => (input.volume = floatArgument(args, 0)));
  method("languageCode", (self) => tag(inputs.get(self).language));
  method("extendedLanguageTag", (self) => tag(inputs.get(self).extendedLanguage));
  const name = (pointer: number) => (pointer ? host.text(pointer) : undefined);
  setter("setLanguageCode:", (input, args) => (input.language = name(args(0)) ?? UNDETERMINED));
  setter("setExtendedLanguageTag:", (input, args) => (input.extendedLanguage = name(args(0))));
  setter("setNaturalSize:", (input, args) => {
    input.size = { width: floatArgument(args, 0), height: floatArgument(args, 1) };
  });
  setter("setTransform:", (input, args) => (input.transform = transformArgument(args, 0)));
  method("metadata", (self) => inputs.get(self).metadata || host.array([]));
  method("setMetadata:", (self, args) => {
    const input = inputs.get(self);
    return replace(host, input.metadata, args(0), (kept) => (input.metadata = kept));
  });
  host.structure(
    INPUT,
    false,
    "naturalSize",
    structureMethod((self, _args, destination) => {
      const { width, height } = inputs.get(self).size;
      writeSize(host, destination, width, height);
    }),
  );
  host.structure(
    INPUT,
    false,
    "transform",
    structureMethod((self, _args, destination) =>
      writeTransform(host, destination, inputs.get(self).transform),
    ),
  );
}

/** Raises unless samples can go into an input. */
export function checkAppending(running: Writers, self: number, method: string): void {
  const input = running.inputs.get(self),
    state = running.writers.find(input.writer),
    refuse = (reason: string) => {
      throw new GuestRaise(INTERNAL_INCONSISTENCY, `*** -[${method}] ${reason}`);
    };
  if (!state || state.status === WriterStatus.Unknown)
    return refuse("Cannot call method when status is 0");
  if (state.status !== WriterStatus.Writing) return;
  if (!state.start)
    refuse("Must start a session (using -[AVAssetWriter startSessionAtSourceTime:]) first");
  if (input.finished) refuse("Cannot append samples after the input was marked as finished");
}

function installWriting(context: ReadingContext, running: Writers): void {
  const { host } = context,
    { inputs, media } = running;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(INPUT, false, selector, implementation);
  method("isReadyForMoreMediaData", (self) => Number(inputs.get(self).ready));
  method("appendSampleBuffer:", async (self, args) => {
    const pointer = args(Argument.First),
      buffer = media.samples.get(pointer),
      name = `${INPUT} appendSampleBuffer:`;
    if (!buffer)
      throw new GuestRaise(INVALID_ARGUMENT, `*** -[${name}] invalid parameter sampleBuffer`);
    checkAppending(running, self, name);
    host.retain(pointer);
    try {
      return await running.append(self, (sink) => sink.append(buffer));
    } finally {
      await host.release(pointer);
    }
  });
  method("markAsFinished", (self) => {
    const { writer } = inputs.get(self);
    if (!running.writers.find(writer)?.status)
      throw new GuestRaise(
        INTERNAL_INCONSISTENCY,
        `*** -[${INPUT} markAsFinished] Cannot call method when status is 0`,
      );
    return running.finishInput(self);
  });
  method("requestMediaDataWhenReadyOnQueue:usingBlock:", async (self, args) => {
    const [queue, block] = [args(Argument.First), args(Argument.Second)],
      input = inputs.get(self);
    if (!block || input.request)
      throw new GuestRaise(
        INVALID_ARGUMENT,
        `*** -[${INPUT} requestMediaDataWhenReadyOnQueue:usingBlock:] ` +
          (block ? "cannot be called more than once" : "invalid parameter block"),
      );
    if (queue) host.retainQueue(queue);
    input.request = { queue, block: await host.copyBlock(block), running: false };
    await running.ask(self);
  });
  // Tracks here have no associations with one another, so none can be made.
  method("canAddTrackAssociationWithTrackOfInput:type:", () => 0);
  method("addTrackAssociationWithTrackOfInput:type:", () => {
    throw new GuestRaise(
      INVALID_ARGUMENT,
      `*** -[${INPUT} addTrackAssociationWithTrackOfInput:type:] The association is not supported`,
    );
  });
  method("dealloc", async (self) => {
    const input = inputs.find(self);
    if (input) {
      input.sink?.close();
      await running.finishInput(self);
      inputs.take(self);
      await releaseAll(host, [input.settings, input.hint, input.metadata]);
    }
    host.destroy(self);
  });
}

/** AVAssetWriterInput: one track of a file that an app writes. */
export function installWriterInputs(context: ReadingContext, running: Writers): void {
  installCreation(context, running);
  installProperties(context, running);
  installWriting(context, running);
}
