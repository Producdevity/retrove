export type Triple = readonly [number, number, number];
const SCALE = 116;
const OFFSET = 16;
const A_SCALE = 500;
const B_SCALE = 200;
const KNEE = 0.206897;
const SLOPE = 0.128419;
const KNEE_OFFSET = 0.137931;
/** XYZ relative to a D65 white to linear sRGB, by rows. */
const TO_RGB = ["3.2406 -1.5372 -0.4986", "-0.9689 1.8758 0.0415", "0.0557 -0.204 1.057"].map(
  (row) => row.split(" ").map(Number),
);
const D65_RED = 0.9505;
const D65_BLUE = 1.089;
const CUBE = 3;
const Curve = { Linear: 0.0031308, Slope: 12.92, Scale: 1.055, Offset: 0.055, Gamma: 2.4 } as const;

const share = (value: number) => (value >= KNEE ? value ** CUBE : SLOPE * (value - KNEE_OFFSET));
const companded = (value: number) => {
  const held = Math.min(1, Math.max(0, value));
  return held <= Curve.Linear
    ? held * Curve.Slope
    : Curve.Scale * held ** (1 / Curve.Gamma) - Curve.Offset;
};

/** The sRGB color, from 0 to 1, that a Lab color looks like under its white point. */
export function labToRgb([lightness, a, b]: Triple): [number, number, number] {
  const middle = (lightness + OFFSET) / SCALE;
  // Scaling by the white points cancels the Lab white, so the color is adapted to D65 at once.
  const x = share(middle + a / A_SCALE) * D65_RED,
    y = share(middle),
    z = share(middle - b / B_SCALE) * D65_BLUE;
  const [red = 0, green = 0, blue = 0] = TO_RGB.map(([first = 0, second = 0, third = 0]) =>
    companded(first * x + second * y + third * z),
  );
  return [red, green, blue];
}
