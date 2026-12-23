import type { MediaParts } from "../media-functions";
import { bufferQueueFunctions } from "./buffer-queue-functions";
import { simpleQueueFunctions } from "./simple-queue-functions";

export const queueFunctions = ({ host, samples }: MediaParts) => ({
  ...simpleQueueFunctions(host),
  ...bufferQueueFunctions(host, samples),
});
