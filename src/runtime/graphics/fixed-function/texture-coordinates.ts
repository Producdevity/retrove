import { floatFromBits } from "../../ios/abi/scalars";
import { FIXED_SCALE, GL, type GraphicsBridge } from "./host";
import { FIXED_TEXTURE_UNITS } from "./matrix-stack";
import type { Vector4 } from "./matrix";
import { Attribute } from "./shader";

const Argument = { Target: 0, S: 1, T: 2, R: 3, Q: 4 } as const;
export const INITIAL_TEXTURE_COORDINATES: Vector4 = [0, 0, 0, 1];

/** The current texture coordinate of every unit, used while its texcoord array is disabled. */
export const initialTextureCoordinates = (): Vector4[] =>
  Array.from({ length: FIXED_TEXTURE_UNITS }, () => INITIAL_TEXTURE_COORDINATES);

/** glMultiTexCoord4{f,x}. */
export function installTextureCoordinates(
  bridge: GraphicsBridge,
  current: () => { readonly textureCoordinates: Vector4[] },
): void {
  for (const [suffix, number] of [
    ["f", floatFromBits],
    ["x", (bits: number) => (bits | 0) / FIXED_SCALE],
  ] as const)
    bridge.register(`MultiTexCoord4${suffix}`, (args) => {
      const unit = args(Argument.Target) - GL.Texture0;
      if (unit < 0 || unit >= FIXED_TEXTURE_UNITS) {
        bridge.host.error(GL.InvalidEnum);
        return;
      }
      current().textureCoordinates[unit] = [
        number(args(Argument.S)),
        number(args(Argument.T)),
        number(args(Argument.R)),
        number(args(Argument.Q)),
      ];
    });
}

/** Sets the constant attribute of every unit whose texcoord array is disabled. */
export function applyTextureCoordinates(
  gl: () => Pick<WebGLRenderingContext, "vertexAttrib4f">,
  coordinates: readonly Vector4[],
  enabledArrays: ReadonlySet<number>,
): void {
  for (const [unit, [s, t, r, q]] of coordinates.entries())
    if (!enabledArrays.has(Attribute.TextureStart + unit))
      gl().vertexAttrib4f(Attribute.TextureStart + unit, s, t, r, q);
}
