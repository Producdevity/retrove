import { ALCError } from "./constants";
import type { ALFunction, OpenALRuntime } from "./runtime";

/** No microphone reaches the guest: capture devices cannot be opened, so the rest are invalid. */
export function captureImports(runtime: OpenALRuntime): Record<string, ALFunction> {
  const invalidDevice: ALFunction = () => {
    runtime.deviceError ||= ALCError.InvalidDevice;
    return 0;
  };
  return {
    _alcCaptureOpenDevice: () => {
      runtime.deviceError ||= ALCError.InvalidValue;
      return 0;
    },
    _alcCaptureCloseDevice: invalidDevice,
    _alcCaptureStart: invalidDevice,
    _alcCaptureStop: invalidDevice,
    _alcCaptureSamples: invalidDevice,
  };
}
