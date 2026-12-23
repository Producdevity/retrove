import { GL } from "./host";
import { isClipPlane } from "./clip-planes";
import { isLight } from "./lighting-shader";

const FIXED_CAPABILITIES: ReadonlySet<number> = new Set([
  GL.AlphaTest,
  GL.Lighting,
  GL.Fog,
  GL.Normalize,
  GL.RescaleNormal,
  GL.ColorMaterial,
  GL.PointSprite,
  GL.ColorLogicOp,
  GL.MatrixPalette,
  GL.PointSmooth,
  GL.LineSmooth,
  GL.Multisample,
  GL.SampleAlphaToOne,
]);

/** Whether glEnable/glDisable of `capability` is tracked here rather than by WebGL. */
export const isFixedCapability = (capability: number): boolean =>
  FIXED_CAPABILITIES.has(capability) || isLight(capability) || isClipPlane(capability);
