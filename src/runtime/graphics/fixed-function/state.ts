import { MatrixState, FIXED_TEXTURE_UNITS } from "./matrix-stack";
import { AlphaFunction, TextureMode } from "./texture-environment";
import { defaultCombine } from "./texture-combine";
import type { Vector4 } from "./matrix";
import { Attribute, type FixedDrawState } from "./shader";
import { Fog } from "./fog";
import { Lighting } from "./lighting";
import { lightingDraw } from "./lighting-shader";
import { GL, type FixedHost } from "./host";
import { ClipPlanes } from "./clip-planes";
import { LogicOp } from "./logic-op";
import { VERTEX_UNITS, type PaletteDraw } from "./matrix-palette";
import { PointState, pointDraw } from "./point";
import { initialTextureCoordinates } from "./texture-coordinates";
import { isComplete } from "../gles/texture-state";
export interface ArrayPointer {
  size: number;
  type: number;
  stride: number;
  pointer: number;
  buffer: number;
}
/** The client arrays a vertex array object owns. */
interface ClientArrays {
  readonly pointers: Map<number, ArrayPointer>;
  readonly enabled: Set<number>;
}
const noArrays = (): ClientArrays => ({ pointers: new Map(), enabled: new Set() });
const initialEnvironment: Vector4 = [0, 0, 0, 0];
export class FixedState {
  readonly #vertexArrays = new Map<number, ClientArrays>([[0, noArrays()]]);
  #arrays = this.#vertexArrays.get(0) ?? noArrays();
  readonly matrices = new MatrixState();
  readonly capabilities = new Set<number>([GL.Multisample]);
  readonly fog = new Fog();
  readonly lighting = new Lighting();
  readonly clip = new ClipPlanes();
  readonly point = new PointState();
  readonly hints = new Map<number, number>();
  readonly textureCoordinates = initialTextureCoordinates();
  readonly textures = Array.from({ length: FIXED_TEXTURE_UNITS }, () => ({
    enabled: false,
    mode: Number(TextureMode.Modulate),
    combine: defaultCombine(),
    coordReplace: false,
    color: initialEnvironment,
    /** GL_TEXTURE_LOD_BIAS_EXT. */
    bias: 0,
  }));
  color: Vector4 = [1, 1, 1, 1];
  normal: readonly [number, number, number] = [0, 0, 1];
  clientTexture = 0;
  alphaFunction: number = AlphaFunction.Always;
  alphaReference = 0;
  logicOp: number = LogicOp.Copy;
  shadeModel: number = GL.Smooth;
  get arrays(): Map<number, ArrayPointer> {
    return this.#arrays.pointers;
  }
  get enabledArrays(): Set<number> {
    return this.#arrays.enabled;
  }
  /** Follows the bound vertex array object. */
  selectArrays(name: number): void {
    let arrays = this.#vertexArrays.get(name);
    if (!arrays) this.#vertexArrays.set(name, (arrays = noArrays()));
    this.#arrays = arrays;
  }
  texture(unit = this.matrices.textureUnit) {
    const value = this.textures[unit];
    if (!value) throw new Error("Invalid ES 1 texture unit.");
    return value;
  }
  /** What the shaders of a draw depend on, for points or for lines and triangles. */
  drawState(host: Pick<FixedHost, "texture">, points: boolean): FixedDrawState {
    const { capabilities } = this,
      sprite = points && capabilities.has(GL.PointSprite);
    const textures = this.textures.flatMap((texture, unit) => {
      if (!texture.enabled) return [];
      const image = host.texture(unit);
      if (!isComplete(image)) return [];
      const { mode, combine, color, bias, coordReplace } = texture;
      return {
        ...{ unit, mode, combine, color, bias },
        format: image.format,
        pointCoord: sprite && coordReplace,
        matrix: this.matrices.texture(unit).value,
      };
    });
    return {
      modelView: this.matrices.modelView.value,
      projection: this.matrices.projection.value,
      palette: this.#palette(),
      rectangle: false,
      textures,
      alphaFunction: capabilities.has(GL.AlphaTest) ? this.alphaFunction : AlphaFunction.Always,
      alphaReference: this.alphaReference,
      point: pointDraw(this.point, points),
      clipPlanes: this.clip.enabled(capabilities),
      pointSizeArray: points && this.enabledArrays.has(Attribute.PointSize),
      pointSmooth: points && !sprite && capabilities.has(GL.PointSmooth),
      lighting: lightingDraw(this.lighting, capabilities),
      shadeModel: this.shadeModel,
      fog: {
        mode: capabilities.has(GL.Fog) ? this.fog.mode : 0,
        density: this.fog.density,
        start: this.fog.start,
        end: this.fog.end,
        color: this.fog.color,
      },
    };
  }
  /** Whether the arrays allow drawing: without positions, or a palette's indices, nothing is. */
  drawable(): boolean {
    const needed = this.capabilities.has(GL.MatrixPalette)
      ? [Attribute.Position, Attribute.Weight, Attribute.MatrixIndex]
      : [Attribute.Position];
    return needed.every((attribute) => this.enabledArrays.has(attribute));
  }
  #palette(): PaletteDraw | null {
    if (!this.capabilities.has(GL.MatrixPalette)) return null;
    const size = (attribute: number) => this.arrays.get(attribute)?.size ?? VERTEX_UNITS;
    return {
      units: Math.min(size(Attribute.Weight), size(Attribute.MatrixIndex)),
      matrices: this.matrices.palette.map(({ value }) => value),
    };
  }
}
