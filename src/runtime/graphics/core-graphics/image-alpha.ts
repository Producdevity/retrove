import { ImageAlpha } from "./image-metadata";

export const FIRST_ALPHA: readonly number[] = [
  ImageAlpha.PremultipliedFirst,
  ImageAlpha.First,
  ImageAlpha.NoneSkipFirst,
];
export const ANY_ALPHA: readonly number[] = [
  ImageAlpha.PremultipliedLast,
  ImageAlpha.PremultipliedFirst,
  ImageAlpha.Last,
  ImageAlpha.First,
];
export const PREMULTIPLIED: readonly number[] = [
  ImageAlpha.PremultipliedLast,
  ImageAlpha.PremultipliedFirst,
];
