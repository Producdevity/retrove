import type { ToolboxFunctions, ToolboxHost } from "../toolbox/host";
import { MusicStatus } from "./status";

/** kAudio_UnimplementedError: the audio unit has no such function. */
const UNIMPLEMENTED = -4;

/** MusicDevice.h. None of the audio units here is an instrument, so none takes notes. */
export function deviceFunctions({ runtime }: ToolboxHost): ToolboxFunctions {
  const refuse = (args: (index: number) => number): number =>
    runtime.units.has(args(0)) || runtime.mixers.has(args(0))
      ? UNIMPLEMENTED
      : MusicStatus.Parameter;
  return {
    _MusicDeviceMIDIEvent: refuse,
    _MusicDeviceSysEx: refuse,
    _MusicDeviceStartNote: refuse,
    _MusicDeviceStopNote: refuse,
  };
}
