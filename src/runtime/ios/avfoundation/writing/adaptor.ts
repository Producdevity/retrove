import { CoreVideoSymbols } from "../../media/core-video-symbols";
import { newDictionary, textEntries } from "../../media/objects/media-host";
import { createPool } from "../../media/pixels/pool-functions";
import { Argument } from "../../objc/host";
import type { GuestArguments } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { AvError } from "../constants";
import { MediaFailure } from "../element";
import type { ReadingContext } from "../reading/context";
import { timeArgument } from "../reading/guest-values";
import { Instances, INVALID_ARGUMENT, releaseAll } from "../reading/instances";
import { PictureSink } from "./sinks";
import { checkAppending } from "./writer-input";
import { WriterStatus } from "./writer-state";
import type { Writers } from "./writers";

const ADAPTOR = "AVAssetWriterInputPixelBufferAdaptor";
const GROUP = "AVAssetWriterInputGroup";
const WIDTH = CoreVideoSymbols._kCVPixelBufferWidthKey;
const HEIGHT = CoreVideoSymbols._kCVPixelBufferHeightKey;

interface AdaptorState {
  /** Retained objects; the attributes may be zero. */
  readonly input: number;
  readonly attributes: number;
  /** The CVPixelBufferPool that the adaptor made, or zero. */
  pool: number;
}

/** The attributes of an app with the size of the video where they have none. */
async function poolAttributes(
  { maker }: ReadingContext,
  attributes: number,
  size: { readonly width: number; readonly height: number },
): Promise<number> {
  const { host } = maker.media,
    entries = textEntries(host, attributes),
    merged = await newDictionary(host);
  await host.send(merged, "addEntriesFromDictionary:", [attributes]);
  for (const [key, value] of [
    [WIDTH, size.width],
    [HEIGHT, size.height],
  ] as const)
    if (!entries.has(key))
      await host.send(merged, "setObject:forKey:", [
        host.foundation.number(value),
        host.autorelease(host.makeString(key)),
      ]);
  return merged;
}

function installCreation({ host }: ReadingContext, { inputs }: Writers, adaptors: Adaptors): void {
  const create = (self: number, args: GuestArguments): number => {
    const [input, attributes] = [args(Argument.First), args(Argument.Second)];
    if (!inputs.find(input))
      throw new GuestRaise(INVALID_ARGUMENT, `*** -[${ADAPTOR} init] invalid parameter input`);
    return adaptors.add(self, {
      input: host.retain(input),
      attributes: attributes ? host.retain(attributes) : 0,
      pool: 0,
    });
  };
  host.method(ADAPTOR, false, "initWithAssetWriterInput:sourcePixelBufferAttributes:", create);
  host.method(
    ADAPTOR,
    true,
    "assetWriterInputPixelBufferAdaptorWithAssetWriterInput:sourcePixelBufferAttributes:",
    (_, args) => host.autorelease(create(host.alloc(host.classNamed(ADAPTOR)), args)),
  );
}
type Adaptors = Instances<AdaptorState>;

function installAdaptor(context: ReadingContext, running: Writers): void {
  const { host } = context,
    { media } = running,
    adaptors: Adaptors = new Instances(ADAPTOR);
  installCreation(context, running, adaptors);
  host.method(ADAPTOR, false, "assetWriterInput", (self) => adaptors.get(self).input);
  host.method(
    ADAPTOR,
    false,
    "sourcePixelBufferAttributes",
    (self) => adaptors.get(self).attributes,
  );
  host.method(ADAPTOR, false, "pixelBufferPool", async (self) => {
    const state = adaptors.get(self),
      { writer, format } = running.inputs.get(state.input);
    if (state.pool) return state.pool;
    if (running.writers.find(writer)?.status !== WriterStatus.Writing || !state.attributes)
      return 0;
    const size = format.kind === "picture" ? format.picture : { width: 0, height: 0 },
      attributes = await poolAttributes(context, state.attributes, size),
      made = await createPool(media.host, media.pools, 0, attributes);
    await host.release(attributes);
    if (typeof made === "number") return 0;
    return (state.pool = made.pool);
  });
  host.method(ADAPTOR, false, "appendPixelBuffer:withPresentationTime:", async (self, args) => {
    const [buffer, time] = [args(Argument.First), timeArgument(args, 1)],
      name = `${ADAPTOR} appendPixelBuffer:withPresentationTime:`,
      { input } = adaptors.get(self);
    if (!media.images.pixels.get(buffer))
      throw new GuestRaise(INVALID_ARGUMENT, `*** -[${name}] invalid parameter pixelBuffer`);
    checkAppending(running, input, name);
    host.retain(buffer);
    try {
      return await running.append(input, async (sink) => {
        if (!(sink instanceof PictureSink))
          throw new MediaFailure(AvError.EncoderNotFound, "Pictures are not stored uncompressed");
        await sink.picture(buffer, time);
      });
    } finally {
      await host.release(buffer);
    }
  });
  host.method(ADAPTOR, false, "dealloc", async (self) => {
    const state = adaptors.take(self);
    if (state) await releaseAll(host, [state.input, state.attributes, state.pool]);
    host.destroy(self);
  });
}

function installGroups({ host, maker }: ReadingContext, { groups }: Writers): void {
  const create = (self: number, args: GuestArguments): number => {
    const [array, preferred] = [args(Argument.First), args(Argument.Second)],
      inputs = array ? [...maker.media.host.items(array)] : [];
    if (preferred && !inputs.includes(preferred))
      throw new GuestRaise(
        INVALID_ARGUMENT,
        `*** -[${GROUP} initWithInputs:defaultInput:] The default input is not one of the inputs`,
      );
    for (const input of inputs) host.retain(input);
    return groups.add(self, { inputs, preferred });
  };
  host.method(GROUP, false, "initWithInputs:defaultInput:", create);
  host.method(GROUP, true, "assetWriterInputGroupWithInputs:defaultInput:", (_, args) =>
    host.autorelease(create(host.alloc(host.classNamed(GROUP)), args)),
  );
  host.method(GROUP, false, "inputs", (self) => host.array(groups.get(self).inputs));
  host.method(GROUP, false, "defaultInput", (self) => groups.get(self).preferred);
  // There are options once the file is written and opened as an asset.
  host.method(GROUP, false, "options", () => host.array([]));
  host.method(GROUP, false, "dealloc", async (self) => {
    await releaseAll(host, groups.take(self)?.inputs ?? []);
    host.destroy(self);
  });
}

/** What hands pixel buffers to an input, and the inputs that stand in for one another. */
export function installAdaptors(context: ReadingContext, running: Writers): void {
  installAdaptor(context, running);
  installGroups(context, running);
}
