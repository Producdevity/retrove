import { floatBits } from "../../abi/scalars";
import { compare } from "../../media/time/arithmetic";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { endOf } from "../timeline/timeline";
import type { ReadingContext } from "../reading/context";
import {
  floatArgument,
  NOTHING,
  spanArgument,
  storeSpan,
  storeWords,
  timeArgument,
} from "../reading/guest-values";
import { replace } from "../reading/instances";
import { TIME_WORDS } from "../time";
import type { MixParameters } from "./audio-mix-state";

const Parameters = "AVAudioMixInputParameters";
const MutableParameters = "AVMutableAudioMixInputParameters";
const Mix = "AVAudioMix";
const MutableMix = "AVMutableAudioMix";

function installParameters({ host, registry, mixes }: ReadingContext): void {
  const { parameters } = mixes;
  const method = (selector: string, implementation: HostMethod) => {
    host.method(Parameters, false, selector, implementation);
  };
  const start = (self: number, track: number) =>
    parameters.add(self, { track, ramps: [], tap: 0, pitch: 0 });
  const create = (track: number) =>
    host.autorelease(start(host.alloc(host.classNamed(MutableParameters)), track));
  method("init", (self) => start(self, 0));
  host.method(MutableParameters, true, "audioMixInputParameters", () => create(0));
  host.method(MutableParameters, true, "audioMixInputParametersWithTrack:", (_, args) =>
    create(registry.tracks.get(args(Argument.First))?.info.id ?? 0),
  );
  method("trackID", (self) => parameters.get(self).track);
  method("audioTapProcessor", (self) => parameters.get(self).tap);
  method("audioTimePitchAlgorithm", (self) => parameters.get(self).pitch);
  const change = (selector: string, implementation: HostMethod) =>
    host.method(MutableParameters, false, selector, implementation);
  change("setTrackID:", (self, args) => {
    parameters.get(self).track = args(Argument.First);
  });
  const property = (selector: string, name: "tap" | "pitch") =>
    change(selector, (self, args) => {
      const state = parameters.get(self);
      return replace(host, state[name], args(Argument.First), (kept) => (state[name] = kept));
    });
  property("setAudioTapProcessor:", "tap");
  property("setAudioTimePitchAlgorithm:", "pitch");
  change("setVolume:atTime:", (self, args) => {
    const volume = floatArgument(args, 0),
      span = { ...NOTHING, start: timeArgument(args, 1) };
    parameters.get(self).ramps.push({ span, from: volume, to: volume });
  });
  change("setVolumeRampFromStartVolume:toEndVolume:timeRange:", (self, args) => {
    const [from, to] = [floatArgument(args, 0), floatArgument(args, 1)];
    parameters.get(self).ramps.push({ span: spanArgument(args, Argument.Third), from, to });
  });
  method("getVolumeRampForTime:startVolume:endVolume:timeRange:", (self, args) => {
    const time = timeArgument(args, 0),
      ramp = rampAt(parameters.get(self), time);
    if (!ramp) return 0;
    storeWords(host, args(TIME_WORDS), [floatBits(ramp.from)]);
    storeWords(host, args(TIME_WORDS + 1), [floatBits(ramp.to)]);
    storeSpan(host, args(TIME_WORDS + Argument.Third), ramp.span);
    return 1;
  });
  for (const selector of ["copy", "copyWithZone:"])
    method(selector, (self) =>
      mixes.copyParameters(self, host.alloc(host.classNamed(MutableParameters))),
    );
  method("dealloc", async (self) => {
    await mixes.dropParameters(self);
    host.destroy(self);
  });
}
/** The ramp that has begun at a time; one that is over leaves its last volume. */
function rampAt({ ramps }: MixParameters, time: ReturnType<typeof timeArgument>) {
  return ramps.findLast(
    ({ span }) =>
      compare(span.start, time) <= 0 && (!span.duration.value || compare(time, endOf(span)) <= 0),
  );
}

function installMixes({ host, mixes, maker }: ReadingContext): void {
  const start = (self: number) => mixes.mixes.add(self, { parameters: [] });
  host.method(Mix, false, "init", start);
  host.method(MutableMix, true, "audioMix", () =>
    host.autorelease(start(host.alloc(host.classNamed(MutableMix)))),
  );
  host.method(Mix, false, "inputParameters", (self) =>
    host.array(mixes.mixes.get(self).parameters),
  );
  host.method(MutableMix, false, "setInputParameters:", (self, args) => {
    const list = args(Argument.First);
    return mixes.setParameters(self, list ? maker.media.host.items(list) : []);
  });
  for (const selector of ["copy", "copyWithZone:"])
    host.method(Mix, false, selector, async (self) => {
      const copy = start(host.alloc(host.classNamed(MutableMix)));
      await mixes.setParameters(copy, mixes.mixes.get(self).parameters);
      return copy;
    });
  host.method(Mix, false, "dealloc", async (self) => {
    await mixes.dropMix(self);
    host.destroy(self);
  });
}

/** AVAudioMix: volumes over time and processing taps for the sound of tracks. */
export function installAudioMixes(context: ReadingContext): void {
  installParameters(context);
  installMixes(context);
}
