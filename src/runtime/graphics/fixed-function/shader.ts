import { alphaRejection, textureExpression, type TextureStage } from "./texture-environment";
import { COMBINE_MODE } from "./texture-combine";
import { fogShader, type FogDraw } from "./fog";
import { clipShader } from "./clip-planes";
import type { Vector4 } from "./matrix";
import { pointShader, type PointDraw } from "./point";
import { GL } from "./host";
import { toGlsl300, type ShaderPair } from "./glsl300";
import { lightingKey, lightingShader, type LightingDraw } from "./lighting-shader";
/** Attribute slots: texture units follow colour, then the normal, then OES point sizes. */
export const Attribute = {
  Position: 0,
  Color: 1,
  TextureStart: 2,
  Normal: 4,
  PointSize: 5,
} as const;
export interface FixedDrawState {
  readonly modelView: Float32Array;
  readonly projection: Float32Array;
  readonly textures: readonly [TextureStage, TextureStage];
  readonly alphaFunction: number;
  readonly alphaReference: number;
  readonly point: PointDraw;
  /** Eye-space equations of the enabled clip planes. */
  readonly clipPlanes: readonly Vector4[];
  /** Per-vertex sizes from glPointSizePointerOES instead of glPointSize. */
  readonly pointSizeArray: boolean;
  /** Points drawn with GL_POINT_SPRITE_OES enabled. */
  readonly pointSprite: boolean;
  readonly fog: FogDraw;
  readonly lighting: LightingDraw | null;
  /** GL_SMOOTH or GL_FLAT; flat needs GLSL ES 3.00 flat varyings. */
  readonly shadeModel: number;
}
/** Whether a stage samples at gl_PointCoord instead of its texture coordinates. */
function replacesCoordinates(state: FixedDrawState, stage: TextureStage): boolean {
  return state.pointSprite && stage.coordReplace;
}
export function programKey(state: FixedDrawState): string {
  return JSON.stringify([
    state.alphaFunction,
    state.pointSizeArray,
    state.point.attenuated,
    state.clipPlanes.length,
    state.fog.mode,
    state.shadeModel,
    lightingKey(state.lighting),
    ...state.textures.map((stage) =>
      stage.enabled
        ? [
            stage.mode,
            stage.format,
            stage.mode === COMBINE_MODE ? stage.combine : 0,
            replacesCoordinates(state, stage),
          ]
        : false,
    ),
  ]);
}
export function shaderSource(state: FixedDrawState): ShaderPair {
  const source = smoothSource(state);
  return state.shadeModel === GL.Flat ? toGlsl300(source) : source;
}
function smoothSource(state: FixedDrawState): ShaderPair {
  const active = state.textures.flatMap((stage, unit) => (stage.enabled ? [{ stage, unit }] : []));
  const fog = fogShader(state.fog.mode),
    lighting = lightingShader(state.lighting);
  const point = pointShader(state.pointSizeArray, state.point.attenuated),
    clip = clipShader(state.clipPlanes.length);
  const varying =
    active.map(({ unit }) => `varying vec4 vTexture${unit};`).join("\n") +
    fog.declarations +
    lighting.varying +
    point.varying +
    clip.varying;
  const vertex = `
attribute vec4 aPosition;
attribute vec4 aColor;
uniform mat4 uModelView;
uniform mat4 uProjection;
${point.declarations}
${clip.declarations}
varying vec4 vColor;
${varying}
${active.map(({ unit }) => `attribute vec4 aTexture${unit}; uniform mat4 uTextureMatrix${unit};`).join("\n")}
${lighting.vertex}
void main() {
 gl_Position = uProjection * uModelView * aPosition;
 ${point.vertex}
 ${clip.vertex}
 ${lighting.main}
 ${fog.vertex}
 ${active.map(({ unit }) => `vTexture${unit} = uTextureMatrix${unit} * aTexture${unit};`).join("\n")}
}`;
  const fragment = `
precision mediump float;
varying vec4 vColor;
uniform float uAlphaReference;
${varying}
${active.map(({ unit }) => `uniform sampler2D uTexture${unit}; uniform vec4 uEnvironment${unit};`).join("\n")}
${fog.fragment}
void main() {
 vec4 color = clamp(vColor, 0.0, 1.0);
 ${lighting.fragment}
 ${point.fragment}
 ${clip.fragment}
 ${active
   .map(({ stage, unit }) => textureExpression(stage, unit, replacesCoordinates(state, stage)))
   .join("\n")}
 ${state.fog.mode ? "color.rgb = mix(uFogColor.rgb, color.rgb, fogFactor());" : ""}
 if (${alphaRejection(state.alphaFunction)}) discard;
 gl_FragColor = color;
}`;
  return { vertex, fragment };
}
