import { COMBINE_MODE, combineExpression, type Combine } from "./texture-combine";

export const TextureFormat = {
  Alpha: 0x1906,
  RGB: 0x1907,
  RGBA: 0x1908,
  Luminance: 0x1909,
  LuminanceAlpha: 0x190a,
} as const;
export const TextureMode = {
  Modulate: 0x2100,
  Decal: 0x2101,
  Replace: 0x1e01,
  Add: 0x0104,
  Blend: 0x0be2,
} as const;
export const AlphaFunction = {
  Never: 0x0200,
  Less: 0x0201,
  Equal: 0x0202,
  LessOrEqual: 0x0203,
  Greater: 0x0204,
  NotEqual: 0x0205,
  GreaterOrEqual: 0x0206,
  Always: 0x0207,
} as const;
/** An enabled texture unit whose texture can be sampled. */
export interface TextureStage {
  readonly unit: number;
  readonly format: number;
  readonly mode: number;
  readonly combine: Combine;
  /** Whether a point sprite replaces the coordinates of this unit. */
  readonly pointCoord: boolean;
  /** Added to the level of detail. */
  readonly bias: number;
  readonly color: readonly [number, number, number, number];
  readonly matrix: Float32Array;
}
const BGRA = 0x80e1;
/** The base format whose components a texture of `format` has. */
function baseFormat(format: number): number {
  if (format === BGRA) return TextureFormat.RGBA;
  return Object.values(TextureFormat).find((base) => base === format) ?? TextureFormat.RGBA;
}
export function textureExpression(stage: TextureStage): string {
  const { unit } = stage,
    format = baseFormat(stage.format),
    bias = stage.bias ? `, uBias${unit}` : "";
  const sample = stage.pointCoord
    ? `texture2D(uTexture${unit}, gl_PointCoord${bias})`
    : `texture2DProj(uTexture${unit}, vTexture${unit}${bias})`;
  const hasColor = format !== TextureFormat.Alpha;
  const hasAlpha =
    format === TextureFormat.Alpha ||
    format === TextureFormat.RGBA ||
    format === TextureFormat.LuminanceAlpha;
  if (stage.mode === COMBINE_MODE)
    return `{ vec4 texel = ${sample}; ${combineExpression(stage.combine, unit)} }`;
  let color: string,
    alpha = hasAlpha ? "color.a * texel.a" : "color.a";
  switch (stage.mode) {
    case TextureMode.Modulate:
      color = hasColor ? "color.rgb * texel.rgb" : "color.rgb";
      break;
    case TextureMode.Replace:
      color = hasColor ? "texel.rgb" : "color.rgb";
      alpha = hasAlpha ? "texel.a" : "color.a";
      break;
    case TextureMode.Add:
      color = hasColor ? "min(color.rgb + texel.rgb, vec3(1.0))" : "color.rgb";
      break;
    case TextureMode.Blend:
      color = hasColor ? `mix(color.rgb, uEnvironment${unit}.rgb, texel.rgb)` : "color.rgb";
      break;
    case TextureMode.Decal:
      // The specification leaves the other formats undefined.
      if (!hasColor) color = "color.rgb";
      else color = hasAlpha ? "mix(color.rgb, texel.rgb, texel.a)" : "texel.rgb";
      alpha = "color.a";
      break;
    default:
      throw new Error("Unsupported ES 1 texture environment mode.");
  }
  return `{ vec4 texel = ${sample}; color = vec4(${color}, ${alpha}); }`;
}
export function alphaRejection(comparison: number): string {
  switch (comparison) {
    case AlphaFunction.Never:
      return "true";
    case AlphaFunction.Less:
      return "color.a >= uAlphaReference";
    case AlphaFunction.Equal:
      return "color.a != uAlphaReference";
    case AlphaFunction.LessOrEqual:
      return "color.a > uAlphaReference";
    case AlphaFunction.Greater:
      return "color.a <= uAlphaReference";
    case AlphaFunction.NotEqual:
      return "color.a == uAlphaReference";
    case AlphaFunction.GreaterOrEqual:
      return "color.a < uAlphaReference";
    case AlphaFunction.Always:
      return "false";
    default:
      throw new Error("Invalid ES 1 alpha comparison.");
  }
}
