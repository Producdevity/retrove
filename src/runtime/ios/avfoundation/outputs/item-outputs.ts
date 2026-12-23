import { doubleWide, f64, u64 } from "../../libc/float-words";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { uptime } from "../../threads/delayed-blocks";
import { structureMethod } from "../../uikit/host";
import type { ItemMedia } from "../item-media";
import type { ReadingContext } from "../reading/context";
import { releaseAll, replace } from "../reading/instances";
import { INVALID_TIME, secondsTime, writeTime } from "../time";
import { ItemOutputs } from "./output-state";
import { announce, installVideoOutput } from "./video-output";

const OUTPUT = "AVPlayerItemOutput";
const VIDEO_OUTPUT = "AVPlayerItemVideoOutput";
const LEGIBLE_OUTPUT = "AVPlayerItemLegibleOutput";
const NANOSECONDS = 1e9;
const DEFAULT_RESOLUTION = "Default";

/** Where an item will be at a time of the host's clock, in seconds since it started. */
function itemSeconds({ surface, seconds }: ItemMedia, host: number): number {
  const ahead = host - Number(uptime()) / NANOSECONDS;
  return Math.max(0, seconds + (surface.paused ? 0 : ahead * surface.playbackRate));
}

function installTimes({ host }: ReadingContext, outputs: ItemOutputs): void {
  const itemTime = (selector: string, hostSeconds: (args: GuestArguments) => number) =>
    host.structure(
      OUTPUT,
      false,
      selector,
      structureMethod((self, args, destination) => {
        const media = outputs.item(self)?.media,
          at = hostSeconds(args);
        writeTime(host, destination, media ? secondsTime(itemSeconds(media, at)) : INVALID_TIME);
      }),
    );
  itemTime("itemTimeForHostTime:", (args) => f64(args, 0));
  itemTime("itemTimeForMachAbsoluteTime:", (args) => Number(u64(args, 0)) / NANOSECONDS);
}

/** Delegates hear from the main run loop, whichever queue they were given with. */
function installDelegates({ host }: ReadingContext, { states }: ItemOutputs): void {
  for (const name of [VIDEO_OUTPUT, LEGIBLE_OUTPUT]) {
    host.method(name, false, "delegate", (self) => states.get(self).delegate);
    host.method(name, false, "delegateQueue", (self) => states.get(self).queue);
    host.method(name, false, "setDelegate:queue:", (self, args) => {
      const state = states.get(self);
      state.delegate = args(Argument.First);
      state.queue = args(Argument.Second);
    });
  }
}

/** Items here have no text that could be handed out, so this output stays silent. */
function installLegibleOutput({ host }: ReadingContext, outputs: ItemOutputs): void {
  const { states } = outputs;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(LEGIBLE_OUTPUT, false, selector, implementation);
  method("init", (self) => outputs.create(self));
  method("initWithMediaSubtypesForNativeRepresentation:", (self) => outputs.create(self));
  method("advanceIntervalForDelegateInvocation", (self) => doubleWide(states.get(self).advance));
  method("setAdvanceIntervalForDelegateInvocation:", (self, args) => {
    states.get(self).advance = f64(args, 0);
  });
  method(
    "textStylingResolution",
    (self) => states.get(self).resolution || host.constant(DEFAULT_RESOLUTION),
  );
  method("setTextStylingResolution:", (self, args) => {
    const state = states.get(self);
    return replace(host, state.resolution, args(0), (kept) => (state.resolution = kept));
  });
}

/** AVPlayerItemOutput and its kinds. */
export function installItemOutputs(context: ReadingContext): void {
  const { host, registry } = context,
    outputs = new ItemOutputs(registry),
    { states } = outputs,
    watched = new WeakSet<ItemMedia>();
  registry.outputsChanged = (pointer) => {
    const item = registry.items.get(pointer);
    if (!item) return;
    outputs.refresh(item);
    for (const output of item.outputs) announce(context, outputs, output);
    if (watched.has(item.media)) return;
    watched.add(item.media);
    item.media.subscribe((change) => {
      for (const output of item.outputs)
        if (change === "status") announce(context, outputs, output);
        else if (change === "seeked") {
          const state = states.find(output);
          if (state) state.taken = undefined;
        }
    });
  };
  host.method(OUTPUT, false, "suppressesPlayerRendering", (self) =>
    Number(states.get(self).suppresses),
  );
  host.method(OUTPUT, false, "setSuppressesPlayerRendering:", (self, args) => {
    states.get(self).suppresses = !!args(Argument.First);
    const item = outputs.item(self);
    if (item) outputs.refresh(item);
  });
  host.method(OUTPUT, false, "dealloc", async (self) => {
    await releaseAll(host, [states.take(self)?.resolution ?? 0]);
    host.destroy(self);
  });
  installTimes(context, outputs);
  installDelegates(context, outputs);
  installVideoOutput(context, outputs);
  installLegibleOutput(context, outputs);
}
