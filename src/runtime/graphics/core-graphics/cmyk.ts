import type { RGBA } from "./colors/model";

/** DeviceCMYK color values: cyan, magenta, yellow, black, then alpha. */
export const CMYK_COMPONENTS = 4;

/**
 * Naive conversion; the runtime has no CMYK color management, so the result is the plain
 * subtractive complement rather than a calibrated match.
 */
export function cmykToRgba([
  cyan = 0,
  magenta = 0,
  yellow = 0,
  black = 0,
  alpha = 1,
]: readonly number[]): RGBA {
  const key = 1 - black;
  return [(1 - cyan) * key, (1 - magenta) * key, (1 - yellow) * key, alpha];
}
