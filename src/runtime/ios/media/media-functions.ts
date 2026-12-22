import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import type { MediaHost } from "./media-host";
import { timeObjectFunctions } from "./time/dictionaries";

/** The CoreMedia and CoreVideo functions that work with CoreFoundation objects. */
export const mediaFunctions = (host: MediaHost): Record<string, CoreFoundationFunction> => ({
  ...timeObjectFunctions(host),
});
