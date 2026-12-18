import { MatrixState, FIXED_TEXTURE_UNITS } from "./matrix-stack";
import { AlphaFunction, TextureFormat, TextureMode } from "./texture-environment";
import { defaultCombine } from "./texture-combine";
import type { Vector4 } from "./matrix";
import { Attribute, type FixedDrawState } from "./shader";
import { Fog } from "./fog";
import { Lighting } from "./lighting";
import { lightingDraw } from "./lighting-shader";
import { GL } from "./host";
import { ClipPlanes } from "./clip-planes";
import { LogicOp } from "./logic-op";
import { PointState, pointDraw } from "./point";
import { initialTextureCoordinates } from "./texture-coordinates";
export interface ArrayPointer {
  size: number;
  type: number;
  stride: number;
  pointer: number;
  buffer: number;
}
const initialEnvironment: Vector4 = [0, 0, 0, 0];
export class FixedState {
  readonly matrices = new MatrixState();
  readonly arrays = new Map<number, ArrayPointer>();
  readonly enabledArrays = new Set<number>();
  readonly capabilities = new Set<number>();
  readonly fog = new Fog();
  readonly lighting = new Lighting();
  readonly clip = new ClipPlanes();
  readonly point = new PointState();
  readonly textureCoordinates = initialTextureCoordinates();
  readonly textures = Array.from({ length: FIXED_TEXTURE_UNITS }, () => ({
    enabled: false,
    handle: 0,
    mode: Number(TextureMode.Modulate),
    combine: defaultCombine(),
    coordReplace: false,
    color: initialEnvironment,
  }));
  color: Vector4 = [1, 1, 1, 1];
  normal: readonly [number, number, number] = [0, 0, 1];
  clientTexture = 0;
  alphaFunction: number = AlphaFunction.Always;
  alphaReference = 0;
  logicOp: number = LogicOp.Copy;
  shadeModel: number = GL.Smooth;
  texture(unit = this.matrices.textureUnit) {
    const value = this.textures[unit];
    if (!value) throw new Error("Invalid ES 1 texture unit.");
    return value;
  }
  drawState(
    formats: ReadonlyMap<number, number>,
    alphaTest: number,
    points: { readonly drawing: boolean; readonly sprite: number },
  ): FixedDrawState {
    const stage = (unit: number) => {
      const texture = this.texture(unit);
      return {
        ...texture,
        format: formats.get(texture.handle) ?? TextureFormat.RGBA,
        matrix: this.matrices.texture(unit).value,
      };
    };
    return {
      modelView: this.matrices.modelView.value,
      projection: this.matrices.projection.value,
      textures: [stage(0), stage(1)],
      alphaFunction: this.capabilities.has(alphaTest) ? this.alphaFunction : AlphaFunction.Always,
      alphaReference: this.alphaReference,
      point: pointDraw(this.point, points.drawing),
      clipPlanes: this.clip.enabled(this.capabilities),
      pointSizeArray: this.enabledArrays.has(Attribute.PointSize),
      pointSprite: points.drawing && this.capabilities.has(points.sprite),
      lighting: lightingDraw(this.lighting, this.capabilities),
      shadeModel: this.shadeModel,
      fog: {
        mode: this.capabilities.has(GL.Fog) ? this.fog.mode : 0,
        density: this.fog.density,
        start: this.fog.start,
        end: this.fog.end,
        color: this.fog.color,
      },
    };
  }
}
