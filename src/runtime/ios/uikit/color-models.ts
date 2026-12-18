import type { RGBA } from "../../graphics/core-graphics/colors/model";

const SEXTANTS = 6;
const Luminance = { Red: 0.299, Green: 0.587, Blue: 0.114 } as const;

const Sector = { Red: 0, Yellow: 1, Green: 2, Cyan: 3, Blue: 4 } as const;
const HUE_OFFSET = { Green: 2, Blue: 4 } as const;

export function hsbToRgb(
  hue: number,
  saturation: number,
  brightness: number,
): [number, number, number] {
  const wrapped = (hue - Math.floor(hue)) * SEXTANTS,
    sector = Math.floor(wrapped),
    fraction = wrapped - sector;
  const low = brightness * (1 - saturation),
    falling = brightness * (1 - saturation * fraction),
    rising = brightness * (1 - saturation * (1 - fraction));
  switch (sector) {
    case Sector.Red:
      return [brightness, rising, low];
    case Sector.Yellow:
      return [falling, brightness, low];
    case Sector.Green:
      return [low, brightness, rising];
    case Sector.Cyan:
      return [low, falling, brightness];
    case Sector.Blue:
      return [rising, low, brightness];
    default:
      return [brightness, low, falling];
  }
}

export function rgbToHsb([red, green, blue]: RGBA): [number, number, number] {
  const high = Math.max(red, green, blue),
    delta = high - Math.min(red, green, blue);
  let hue = 0;
  if (delta) {
    if (high === red) hue = ((green - blue) / delta) % SEXTANTS;
    else if (high === green) hue = (blue - red) / delta + HUE_OFFSET.Green;
    else hue = (red - green) / delta + HUE_OFFSET.Blue;
    hue = (hue < 0 ? hue + SEXTANTS : hue) / SEXTANTS;
  }
  return [hue, high ? delta / high : 0, high];
}

export function luminance([red, green, blue]: RGBA): number {
  return Luminance.Red * red + Luminance.Green * green + Luminance.Blue * blue;
}

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
