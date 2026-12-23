import { doubleBits, floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { SILENCE_DB } from "../../audio/player/meters";
import { delegateAccessors } from "../services/host";
import { AvClass } from "./constants";
import type { AvHost } from "./host";

interface Recorder {
  readonly url: number;
  readonly settings: number;
  metering: boolean;
  /** Retained descriptions of the channels to record. */
  channels: number;
}

/**
 * AVAudioRecorder without microphone access: AVAudioSession reports record permission as denied,
 * so it initializes but never starts recording, as it does on an iPhone that refused the microphone.
 */
export function installRecorder(host: AvHost): void {
  host.hostClass(AvClass.Recorder, AvClass.Object);
  const recorders = new Map<number, Recorder>();
  const recorder = (self: number): Recorder => {
    const found = recorders.get(self);
    if (!found) throw new Error("AVAudioRecorder has not been initialized.");
    return found;
  };
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Recorder, false, selector, implementation);
  method("initWithURL:settings:error:", (self, args) => {
    const error = args(Argument.Third);
    if (error) host.write(error, 0);
    recorders.set(self, {
      url: host.retain(args(Argument.First)),
      settings: args(Argument.Second) ? host.retain(args(Argument.Second)) : 0,
      metering: false,
      channels: 0,
    });
    return self;
  });
  for (const selector of [
    "prepareToRecord",
    "record",
    "recordForDuration:",
    "recordAtTime:",
    "recordAtTime:forDuration:",
    "deleteRecording",
    "isRecording",
  ])
    method(selector, () => 0);
  for (const selector of ["pause", "stop", "updateMeters"]) method(selector, () => undefined);
  for (const selector of ["currentTime", "deviceCurrentTime"])
    method(selector, () => doubleBits(0));
  for (const selector of ["peakPowerForChannel:", "averagePowerForChannel:"])
    method(selector, () => floatBits(SILENCE_DB));
  method("url", (self) => recorder(self).url);
  method("settings", (self) => recorder(self).settings);
  method("channelAssignments", (self) => recorder(self).channels);
  method("setChannelAssignments:", async (self, args) => {
    const state = recorder(self),
      old = state.channels;
    state.channels = args(Argument.First) ? host.retain(args(Argument.First)) : 0;
    if (old) await host.release(old);
  });
  method("isMeteringEnabled", (self) => Number(recorder(self).metering));
  method("setMeteringEnabled:", (self, args) => {
    recorder(self).metering = !!args(Argument.First);
  });
  delegateAccessors(host, AvClass.Recorder, new Map());
  method("dealloc", async (self) => {
    const state = recorders.get(self);
    recorders.delete(self);
    if (state) {
      await host.release(state.url);
      await host.release(state.settings);
      await host.release(state.channels);
    }
    host.destroy(self);
  });
}
