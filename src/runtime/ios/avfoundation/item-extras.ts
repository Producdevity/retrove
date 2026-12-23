import { Argument } from "../objc/host";
import type { GuestArguments, HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { AvClass, TimePitch } from "./constants";
import type { AvHost } from "./host";
import { readTime, timeSeconds, writeTime } from "./time";
import type { AvRegistry, ItemState } from "./state";

const MIX = "audioMix";
const KEYS_PROPERTY = "automaticallyLoadedAssetKeys";
/** Object properties an item only stores, by getter and setter. */
const STORED = [
  [MIX, "setAudioMix:"],
  ["videoComposition", "setVideoComposition:"],
  ["textStyleRules", "setTextStyleRules:"],
  ["audioTimePitchAlgorithm", "setAudioTimePitchAlgorithm:"],
] as const;
/** Properties that are nil because items here have no logs, dates, metadata or compositors. */
const ABSENT = [
  "accessLog",
  "errorLog",
  "currentDate",
  "timedMetadata",
  "customVideoCompositor",
  "selectedMediaOptionInMediaSelectionGroup:",
] as const;

/** Plays an item as its audio mix wants, for which another movie may have to be made. */
function renderItem(host: AvHost, registry: AvRegistry, state: ItemState): void {
  void import("./mixing/item-mix")
    .then(({ mixItem }) => mixItem(host, registry, state))
    .catch((error: unknown) => host.note("The audio mix of an item failed", error));
}

/** Keeps the keys an item was created to load as the property apps can read back. */
export function storeLoadedKeys(
  host: AvHost,
  registry: AvRegistry,
  item: number,
  keys: number,
): void {
  if (keys) registry.item(item).props.set(KEYS_PROPERTY, host.retain(keys));
}

export async function releaseItemExtras(host: AvHost, state: ItemState): Promise<void> {
  for (const object of [...state.props.values(), ...state.outputs]) await host.release(object);
  state.props.clear();
  state.outputs = [];
  for (const track of state.tracks) await host.release(track);
  state.tracks = [];
}

async function store(host: AvHost, state: ItemState, name: string, value: number): Promise<void> {
  const previous = state.props.get(name);
  if (value) state.props.set(name, host.retain(value));
  else state.props.delete(name);
  if (previous) await host.release(previous);
}

function installEndTimes(host: AvHost, registry: AvRegistry): void {
  for (const [name, setter, forward] of [
    ["forwardPlaybackEndTime", "setForwardPlaybackEndTime:", true],
    ["reversePlaybackEndTime", "setReversePlaybackEndTime:", false],
  ] as const) {
    host.structure(
      AvClass.Item,
      false,
      name,
      structureMethod((self, _args, destination) => {
        const state = registry.item(self);
        writeTime(host, destination, forward ? state.forwardEnd : state.reverseEnd);
      }),
    );
    host.method(AvClass.Item, false, setter, (self, args) => {
      const state = registry.item(self);
      const time = readTime(args, Argument.First);
      if (!forward) state.reverseEnd = time;
      else {
        state.forwardEnd = time;
        state.media.setEndLimit(timeSeconds(time));
      }
    });
  }
}

function installOutputs(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Item, false, selector, implementation);
  method("outputs", (self) => host.array(registry.item(self).outputs));
  method("addOutput:", (self, args) => {
    const state = registry.item(self);
    const output = args(Argument.First);
    if (output && !state.outputs.includes(output)) state.outputs.push(host.retain(output));
  });
  method("removeOutput:", async (self, args) => {
    const state = registry.item(self);
    const output = args(Argument.First);
    if (!state.outputs.includes(output)) return;
    state.outputs = state.outputs.filter((entry) => entry !== output);
    await host.release(output);
  });
}

function installUnavailable(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Item, false, selector, implementation);
  for (const name of ABSENT) method(name, () => 0);
  method("seekToDate:", () => 0);
  method("seekToDate:completionHandler:", () => 0);
  method("stepByCount:", () => undefined);
  method("selectMediaOption:inMediaSelectionGroup:", () => undefined);
  method("selectMediaOptionAutomaticallyInMediaSelectionGroup:", () => undefined);
  method("seekingWaitsForVideoCompositionRendering", (self) =>
    Number(registry.item(self).seekWaitsForComposition),
  );
  method("setSeekingWaitsForVideoCompositionRendering:", (self, args) => {
    registry.item(self).seekWaitsForComposition = !!args(Argument.First);
  });
}

/** AVPlayerItem properties apps set and read back, and the ones this host cannot provide. */
export function installItemExtras(
  host: AvHost,
  registry: AvRegistry,
  create: (self: number, asset: number) => number,
): void {
  installEndTimes(host, registry);
  installOutputs(host, registry);
  installUnavailable(host, registry);
  for (const [getter, setter] of STORED) {
    host.method(AvClass.Item, false, getter, (self) => {
      const stored = registry.item(self).props.get(getter);
      if (stored) return stored;
      return getter === "audioTimePitchAlgorithm"
        ? host.constant(TimePitch.LowQualityZeroLatency)
        : 0;
    });
    host.method(AvClass.Item, false, setter, async (self, args) => {
      const state = registry.item(self),
        changes = getter === MIX && args(Argument.First) !== (state.props.get(getter) ?? 0);
      await store(host, state, getter, args(Argument.First));
      if (changes) renderItem(host, registry, state);
    });
  }
  host.method(
    AvClass.Item,
    false,
    KEYS_PROPERTY,
    (self) => registry.item(self).props.get(KEYS_PROPERTY) ?? host.array([]),
  );
  const copy = (self: number) => {
    const source = registry.item(self);
    const item = create(host.alloc(host.classNamed(AvClass.Item)), source.asset);
    const made = registry.item(item);
    made.forwardEnd = source.forwardEnd;
    made.reverseEnd = source.reverseEnd;
    made.media.setEndLimit(timeSeconds(source.forwardEnd));
    return item;
  };
  for (const selector of ["copy", "copyWithZone:"])
    host.method(AvClass.Item, false, selector, (self: number, _args: GuestArguments) => copy(self));
}
