import { hintQuery } from "./hints";
import { LIGHT_COUNT } from "./lighting";
import { VERTEX_UNITS } from "./matrix-palette";
import { PALETTE_MATRICES } from "./matrix-stack";
import { MAX_POINT_SIZE } from "./point";
import { Attribute } from "./shader";
import type { ArrayPointer, FixedState } from "./state";
import { MAX_LOD_BIAS } from "./texture-bindings";

const FLOAT = 0x1406;
const UNSIGNED_BYTE = 0x1401;
/** What glGet reports about an array. */
interface ArrayNames {
  readonly attribute: (state: FixedState) => number;
  readonly fields: Readonly<Record<number, keyof ArrayPointer>>;
  /** The initial number of components. */
  readonly size: number;
}
const FULL_SIZE = 4;
const NORMAL_SIZE = 3;
const ARRAYS: readonly ArrayNames[] = [
  {
    attribute: () => Attribute.Position,
    fields: { 0x807a: "size", 0x807b: "type", 0x807c: "stride", 0x8896: "buffer" },
    size: FULL_SIZE,
  },
  {
    attribute: () => Attribute.Normal,
    fields: { 0x807e: "type", 0x807f: "stride", 0x8897: "buffer" },
    size: NORMAL_SIZE,
  },
  {
    attribute: () => Attribute.Color,
    fields: { 0x8081: "size", 0x8082: "type", 0x8083: "stride", 0x8898: "buffer" },
    size: FULL_SIZE,
  },
  {
    attribute: (state) => Attribute.TextureStart + state.clientTexture,
    fields: { 0x8088: "size", 0x8089: "type", 0x808a: "stride", 0x889a: "buffer" },
    size: FULL_SIZE,
  },
  {
    attribute: () => Attribute.PointSize,
    fields: { 0x898a: "type", 0x898b: "stride", 0x8b9f: "buffer" },
    size: 1,
  },
  {
    attribute: () => Attribute.MatrixIndex,
    fields: { 0x8846: "size", 0x8847: "type", 0x8848: "stride", 0x8b9e: "buffer" },
    size: 0,
  },
  {
    attribute: () => Attribute.Weight,
    fields: { 0x86ab: "size", 0x86a9: "type", 0x86aa: "stride", 0x889e: "buffer" },
    size: 0,
  },
];
const ARRAY_NAMES = new Map(
  ARRAYS.flatMap((array) =>
    Object.entries(array.fields).map(([name, field]) => [Number(name), { array, field }] as const),
  ),
);
function arrayParameter(state: FixedState, name: number): number | undefined {
  const found = ARRAY_NAMES.get(name);
  if (!found) return undefined;
  const { array, field } = found,
    attribute = array.attribute(state),
    type = attribute === Attribute.MatrixIndex ? UNSIGNED_BYTE : FLOAT,
    initial = { size: array.size, type, stride: 0, pointer: 0, buffer: 0 };
  return (state.arrays.get(attribute) ?? initial)[field];
}

const Parameter = {
  LightModelTwoSide: 0x0b52,
  LightModelAmbient: 0x0b53,
  FogDensity: 0x0b62,
  FogStart: 0x0b63,
  FogEnd: 0x0b64,
  FogMode: 0x0b65,
  FogColor: 0x0b66,
  MaxLights: 0x0d31,
  SmoothPointSizeRange: 0x0b12,
  SmoothLineWidthRange: 0x0b22,
  CurrentColor: 0x0b00,
  CurrentNormal: 0x0b02,
  AlphaReference: 0x0bc2,
  MaxPaletteMatrices: 0x8842,
  MaxVertexUnits: 0x86a4,
  CurrentPaletteMatrix: 0x8843,
  MaxTextureLodBias: 0x84fd,
} as const;
/** Values that integer queries scale from [-1, 1]. */
export const NORMALIZED_PARAMETERS: ReadonlySet<number> = new Set([
  Parameter.CurrentColor,
  Parameter.CurrentNormal,
  Parameter.LightModelAmbient,
  Parameter.FogColor,
  Parameter.AlphaReference,
]);
/** Smooth points have the sizes of aliased ones; smooth lines are drawn as aliased ones. */
const SMOOTH_POINT_SIZES = [1, MAX_POINT_SIZE] as const;
const SMOOTH_LINE_WIDTHS = [1, 1] as const;

/** State and limits beyond the matrices and current values of `fixedParameter`. */
export function extendedParameter(
  state: FixedState,
  name: number,
): number | readonly number[] | undefined {
  const { fog, lighting, matrices } = state;
  switch (name) {
    case Parameter.LightModelTwoSide:
      return Number(lighting.twoSided);
    case Parameter.LightModelAmbient:
      return lighting.ambient;
    case Parameter.FogDensity:
      return fog.density;
    case Parameter.FogStart:
      return fog.start;
    case Parameter.FogEnd:
      return fog.end;
    case Parameter.FogMode:
      return fog.mode;
    case Parameter.FogColor:
      return fog.color;
    case Parameter.MaxLights:
      return LIGHT_COUNT;
    case Parameter.SmoothPointSizeRange:
      return SMOOTH_POINT_SIZES;
    case Parameter.SmoothLineWidthRange:
      return SMOOTH_LINE_WIDTHS;
    case Parameter.MaxPaletteMatrices:
      return PALETTE_MATRICES;
    case Parameter.MaxVertexUnits:
      return VERTEX_UNITS;
    case Parameter.CurrentPaletteMatrix:
      return matrices.paletteIndex;
    case Parameter.MaxTextureLodBias:
      return MAX_LOD_BIAS;
  }
  return hintQuery(state.hints, name) ?? arrayParameter(state, name);
}
