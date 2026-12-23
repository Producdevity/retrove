import type { MediaHost } from "../objects/media-host";
import { clockFunctions, syncFunctions } from "./clock-functions";
import type { Clocks } from "./clocks";
import { timebaseFunctions } from "./timebase-functions";
import { timebaseTimerFunctions } from "./timer-functions";

export const allClockFunctions = (host: MediaHost, clocks: Clocks) => ({
  ...clockFunctions(host, clocks),
  ...syncFunctions(host, clocks),
  ...timebaseFunctions(host, clocks),
  ...timebaseTimerFunctions(clocks),
});
