import { areaOf, EVERYWHERE } from "../image/area";
import { painted, premultiplied, type Color, type Picture } from "../image/raster";
import { solid } from "../image/sources";
import { qrModules } from "../qr/code";
import { mix } from "./pointwise";
import { Key, type FilterInputs, type FilterOutputs } from "./inputs";

const HALF = 0.5;
/** Widths after which a pattern repeats. */
const PERIOD = 2;
/** The exponent of the Gaussian where a gradient ends: three standard deviations out. */
const GAUSSIAN_END = 4.5;
const Smooth = { Square: 3, Cube: 2 } as const;
/** Light modules around a QR code. */
const QUIET_MODULES = 1;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
/** Paints from `color0` to `color1` by a share for each point. */
function shaded(inputs: FilterInputs, share: (x: number, y: number) => number): Picture {
  const from = premultiplied(inputs.color("inputColor0")),
    to = premultiplied(inputs.color("inputColor1"));
  return painted(EVERYWHERE, (x, y, out, at) => {
    const part = share(x, y);
    from.forEach((value, channel) => {
      out[at + channel] = mix(value, to[channel] ?? 0, part);
    });
  });
}
function linear(inputs: FilterInputs, ease: (share: number) => number): Picture {
  const [x0 = 0, y0 = 0] = inputs.vector("inputPoint0"),
    [x1 = 0, y1 = 0] = inputs.vector("inputPoint1"),
    [across, up] = [x1 - x0, y1 - y0],
    length = across * across + up * up;
  return shaded(inputs, (x, y) =>
    ease(length ? clamp01(((x - x0) * across + (y - y0) * up) / length) : 1),
  );
}
/** 0 in the first `width` pixels, 1 in the next ones and so on, softer below a sharpness of 1. */
function alternation(distance: number, width: number, sharpness: number): number {
  const place = distance / (width || 1),
    within = place - Math.floor(place * HALF) * PERIOD,
    second = within >= 1;
  const edge = Math.min(within % 1, 1 - (within % 1)),
    softness = (1 - clamp01(sharpness)) * HALF,
    own = softness > 0 ? Math.min(1, HALF + (edge / softness) * HALF) : 1;
  return second ? own : 1 - own;
}

export const generatorOutputs: FilterOutputs = {
  CIConstantColorGenerator: (inputs) => solid(inputs.color(Key.Color)),
  CILinearGradient: (inputs) => linear(inputs, (share) => share),
  CISmoothLinearGradient: (inputs) =>
    linear(inputs, (share) => share * share * (Smooth.Square - Smooth.Cube * share)),
  CIRadialGradient: (inputs) => {
    const [x0 = 0, y0 = 0] = inputs.vector(Key.Center),
      inner = inputs.number("inputRadius0"),
      span = inputs.number("inputRadius1") - inner;
    return shaded(inputs, (x, y) => {
      const beyond = Math.hypot(x - x0, y - y0) - inner;
      return span ? clamp01(beyond / span) : Number(beyond > 0);
    });
  },
  CIGaussianGradient: (inputs) => {
    const [x0 = 0, y0 = 0] = inputs.vector(Key.Center),
      radius = inputs.number(Key.Radius),
      end = Math.exp(-GAUSSIAN_END);
    return shaded(inputs, (x, y) => {
      const distance = Math.hypot(x - x0, y - y0) / radius;
      return distance < 1
        ? 1 - (Math.exp(-GAUSSIAN_END * distance * distance) - end) / (1 - end)
        : 1;
    });
  },
  CICheckerboardGenerator: (inputs) => {
    const [x0 = 0, y0 = 0] = inputs.vector(Key.Center),
      width = inputs.number(Key.Width),
      sharpness = inputs.number(Key.Sharpness);
    return shaded(inputs, (x, y) => {
      const column = alternation(x - x0, width, sharpness),
        row = alternation(y - y0, width, sharpness);
      return column + row - (column + column) * row;
    });
  },
  CIStripesGenerator: (inputs) => {
    const [x0 = 0] = inputs.vector(Key.Center),
      width = inputs.number(Key.Width),
      sharpness = inputs.number(Key.Sharpness);
    return shaded(inputs, (x) => alternation(x - x0, width, sharpness));
  },
  CIQRCodeGenerator: (inputs) => {
    const message = inputs.bytes("inputMessage"),
      modules = message && qrModules(message, inputs.text("inputCorrectionLevel"));
    if (!modules) return undefined;
    const size = modules.length + QUIET_MODULES + QUIET_MODULES,
      dark: Color = [0, 0, 0, 1],
      light: Color = [1, 1, 1, 1];
    return painted(areaOf(0, 0, size, size), (x, y, out, at) => {
      const row = modules[size - 1 - QUIET_MODULES - Math.floor(y)];
      out.set(row?.[Math.floor(x) - QUIET_MODULES] ? dark : light, at);
    });
  },
};
