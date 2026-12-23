import { audioSummaryFunctions } from "./formats/audio-summary-functions";
import { metadataFormatFunctions, timeCodeFunctions } from "./formats/data-format-functions";
import { h264Functions } from "./formats/h264-functions";
import { textFormatFunctions } from "./formats/text-functions";
import type { MediaParts } from "./media-functions";
import { attributeFunctions } from "./pixels/attribute-functions";
import { pixelFormatFunctions } from "./pixels/format-functions";
import { memoryPoolFunctions } from "./pools/memory-pools";
import { outputTimes } from "./samples/output-times";
import { outputTimingFunctions } from "./samples/output-timing-functions";

/** The rarely used functions for formats, pixel buffers and memory. */
export const dataFunctions = ({ host, formats, images, samples }: MediaParts) => ({
  ...memoryPoolFunctions(host),
  ...h264Functions(host, formats),
  ...textFormatFunctions(host, formats),
  ...timeCodeFunctions(host, formats),
  ...metadataFormatFunctions(host, formats),
  ...audioSummaryFunctions(host, formats),
  ...outputTimingFunctions(host, samples, outputTimes(host, samples)),
  ...attributeFunctions(host, images.pixels),
  ...pixelFormatFunctions(host),
});
