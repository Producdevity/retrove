import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { audioSampleFunctions } from "./audio-functions";
import { copyFunctions } from "./copy-functions";
import { creationFunctions } from "./creation-functions";
import type { SampleParts } from "./creation-functions";
import { outputTimes } from "./output-times";
import { queryFunctions } from "./query-functions";
import { sampleTimeFunctions } from "./time-functions";

/** The CMSampleBuffer functions. */
export const sampleBufferFunctions = (
  host: MediaHost,
  parts: SampleParts,
): Record<string, CoreFoundationFunction> => ({
  ...creationFunctions(host, parts),
  ...copyFunctions(host, parts),
  ...queryFunctions(host, parts),
  ...sampleTimeFunctions(host, parts.samples, outputTimes(host, parts.samples)),
  ...audioSampleFunctions(host, parts),
});
