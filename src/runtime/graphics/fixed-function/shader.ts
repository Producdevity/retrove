import { alphaRejection, textureExpression, type TextureStage } from "./texture-environment";
import { COMBINE_MODE, combineKey } from "./texture-combine";
import { fogShader, type FogDraw } from "./fog";
import { clipShader } from "./clip-planes";
import type { Vector4 } from "./matrix";
import { paletteShader, type PaletteDraw } from "./matrix-palette";
import { pointShader, type PointDraw } from "./point";
import { GL } from "./host";
import { toGlsl300, type ShaderPair } from "./glsl300";
import { lightingKey, lightingShader, type LightingDraw } from "./lighting-shader";
/** Attribute slots: the texture units follow colour, then come the less common arrays. */
export const Attribute = {
  Position: 0,
  Color: 1,
  TextureStart: 2,
  Normal: 10,
  PointSize: 11,
  Weight: 12,
  MatrixIndex: 13,
} as const;
export interface FixedDrawState {
  readonly modelView: Float32Array;
  readonly projection: Float32Array;
  /** The matrices of GL_OES_matrix_palette, which then replace the modelview matrix. */
  readonly palette: PaletteDraw | null;
  /** Whether glDrawTexOES draws a rectangle of the window instead of the guest's arrays. */
  readonly rectangle: boolean;
  /** The units that texture, in order. */
  readonly textures: readonly TextureStage[];
  readonly alphaFunction: number;
  readonly alphaReference: number;
  readonly point: PointDraw;
  /** Eye-space equations of the enabled clip planes. */
  readonly clipPlanes: readonly Vector4[];
  /** Per-vertex sizes from glPointSizePointerOES instead of glPointSize. */
  readonly pointSizeArray: boolean;
  /** Points drawn as circles. */
  readonly pointSmooth: boolean;
  readonly fog: FogDraw;
  readonly lighting: LightingDraw | null;
  /** GL_SMOOTH or GL_FLAT; flat needs GLSL ES 3.00 flat varyings. */
  readonly shadeModel: number;
}
/** The attributes that the program for `state` reads. */
export function drawAttributes(state: FixedDrawState): number[] {
  const { lighting, palette } = state,
    used: number[] = [Attribute.Position];
  if (!lighting || lighting.colorMaterial) used.push(Attribute.Color);
  if (state.rectangle) return used;
  for (const { unit, pointCoord } of state.textures)
    if (!pointCoord) used.push(Attribute.TextureStart + unit);
  if (lighting) used.push(Attribute.Normal);
  if (state.pointSizeArray) used.push(Attribute.PointSize);
  if (palette) used.push(Attribute.Weight, Attribute.MatrixIndex);
  return used;
}
const stageKey = (stage: TextureStage): string =>
  `${stage.unit},${stage.mode},${stage.format},${stage.pointCoord},${stage.bias !== 0},${
    stage.mode === COMBINE_MODE ? combineKey(stage.combine) : ""
  }`;
export function programKey(state: FixedDrawState): string {
  let key = `${state.alphaFunction}|${state.pointSizeArray}|${state.point.attenuated}|${state.pointSmooth}|${
    state.clipPlanes.length
  }|${state.fog.mode}|${state.shadeModel}|${state.rectangle}|${state.palette?.units ?? 0}|${lightingKey(state.lighting)}`;
  for (const stage of state.textures) key += `|${stageKey(stage)}`;
  return key;
}
export function shaderSource(state: FixedDrawState): ShaderPair {
  const source = smoothSource(state);
  return state.shadeModel === GL.Flat ? toGlsl300(source) : source;
}
/** Texture coordinates and distances need more than the ten bits of a mediump mantissa. */
const COORDINATE_PRECISION = `#ifdef GL_FRAGMENT_PRECISION_HIGH
#define COORDINATE highp
#else
#define COORDINATE mediump
#endif`;
interface Parts {
  readonly varying: string;
  readonly fog: ReturnType<typeof fogShader>;
  readonly lighting: ReturnType<typeof lightingShader>;
  readonly point: ReturnType<typeof pointShader>;
  readonly clip: ReturnType<typeof clipShader>;
  readonly position: ReturnType<typeof paletteShader>;
}
function smoothSource(state: FixedDrawState): ShaderPair {
  const fog = fogShader(state.fog.mode),
    position = paletteShader(state.palette, state.lighting !== null),
    lighting = lightingShader(state.lighting, position.normal);
  const point = pointShader(state.pointSizeArray, state.point.attenuated, state.pointSmooth),
    clip = clipShader(state.clipPlanes.length);
  const varying =
    state.textures.map(({ unit }) => `varying COORDINATE vec4 vTexture${unit};`).join("\n") +
    fog.declarations +
    lighting.varying +
    point.varying +
    clip.varying;
  const parts = { varying, fog, lighting, point, clip, position };
  return {
    vertex: state.rectangle ? rectangleVertex(state, parts) : vertexSource(state, parts),
    fragment: fragmentSource(state, parts),
  };
}
function vertexSource(state: FixedDrawState, parts: Parts): string {
  const { varying, fog, lighting, point, clip, position } = parts;
  return `
#define COORDINATE highp
attribute vec4 aPosition;
attribute vec4 aColor;
uniform mat4 uProjection;
${position.declarations}
${point.declarations}
${clip.declarations}
varying vec4 vColor;
${varying}
${state.textures.map(({ unit }) => `attribute vec4 aTexture${unit}; uniform mat4 uTextureMatrix${unit};`).join("\n")}
${lighting.vertex}
void main() {
 vec4 eye = ${position.eye};
 gl_Position = uProjection * eye;
 ${point.vertex}
 ${clip.vertex}
 ${lighting.main}
 ${fog.vertex}
 ${state.textures.map(({ unit }) => `vTexture${unit} = uTextureMatrix${unit} * aTexture${unit};`).join("\n")}
}`;
}
/** A rectangle in window coordinates: no matrices, and no distance to the viewer for fog. */
function rectangleVertex(state: FixedDrawState, { varying }: Parts): string {
  return `
#define COORDINATE highp
attribute vec4 aPosition;
attribute vec4 aColor;
uniform vec4 uRectangle;
uniform float uDepth;
varying vec4 vColor;
${varying}
${state.textures.map(({ unit }) => `uniform vec4 uCrop${unit};`).join("\n")}
void main() {
 gl_Position = vec4(mix(uRectangle.xy, uRectangle.zw, aPosition.xy), uDepth, 1.0);
 vColor = aColor;
 ${state.fog.mode ? "vFogDepth = 0.0;" : ""}
 ${state.textures.map(({ unit }) => `vTexture${unit} = vec4(uCrop${unit}.xy + aPosition.xy * uCrop${unit}.zw, 0.0, 1.0);`).join("\n")}
}`;
}
function fragmentSource(state: FixedDrawState, parts: Parts): string {
  const { varying, fog, lighting, point, clip } = parts;
  return `
${COORDINATE_PRECISION}
precision mediump float;
varying vec4 vColor;
uniform float uAlphaReference;
${varying}
${state.textures.map(({ unit, bias }) => `uniform sampler2D uTexture${unit}; uniform vec4 uEnvironment${unit};${bias ? ` uniform float uBias${unit};` : ""}`).join("\n")}
${fog.fragment}
void main() {
 vec4 color = clamp(vColor, 0.0, 1.0);
 ${lighting.fragment}
 ${clip.fragment}
 ${state.textures.map(textureExpression).join("\n")}
 ${state.fog.mode ? "color.rgb = mix(uFogColor.rgb, color.rgb, fogFactor());" : ""}
 ${point.fragment}
 if (${alphaRejection(state.alphaFunction)}) discard;
 gl_FragColor = color;
}`;
}
