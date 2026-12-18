import { SPOT_OFF_DEGREES } from "./specs";
import type { EffectState } from "./state";

/** The parts of the effect that change the generated program. */
export interface Features {
  readonly lights: readonly { readonly index: number; readonly spot: boolean }[];
  readonly perPixel: boolean;
  readonly twoSided: boolean;
  readonly colorMaterial: boolean;
  readonly vertexColor: boolean;
  readonly textures: readonly { readonly unit: number; readonly mode: number }[];
  readonly fog: number | undefined;
}
export function featuresOf(state: EffectState): Features {
  const lit = state.lights.length > 0;
  return {
    lights: state.lights.map(({ index, spotCutoff }) => ({
      index,
      spot: spotCutoff !== SPOT_OFF_DEGREES,
    })),
    perPixel: lit && state.perPixel,
    twoSided: lit && state.twoSided,
    colorMaterial: lit && state.colorMaterial,
    vertexColor: !state.useConstantColor,
    textures: state.textures.map(({ unit, envMode }) => ({ unit, mode: envMode })),
    fog: state.fog?.mode,
  };
}
export const featureKey = (features: Features): string => JSON.stringify(features);
