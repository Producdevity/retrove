import { FogMode, TextureEnvMode } from "../constants";
import type { Features } from "./features";
import { lightingFunction, lightUniforms } from "./lighting-source";

const FRAGMENT_PRECISION = [
  "#ifdef GL_FRAGMENT_PRECISION_HIGH",
  "precision highp float;",
  "#else",
  "precision mediump float;",
  "#endif",
];
const lit = (features: Features): boolean => features.lights.length > 0;
const colorSource = (features: Features): string =>
  features.vertexColor ? "a_color" : "u_constantColor";
const needsEye = (features: Features): boolean => lit(features) || features.fog !== undefined;
const materialColors = (features: Features): [string, string] =>
  features.colorMaterial ? ["v_color", "v_color"] : ["u_materialAmbient", "u_materialDiffuse"];

export function vertexSource(features: Features): string[] {
  const perVertex = lit(features) && !features.perPixel;
  const lines = ["attribute vec4 a_position;", "uniform mat4 u_modelviewProjection;"];
  lines.push(features.vertexColor ? "attribute vec4 a_color;" : "uniform vec4 u_constantColor;");
  lines.push("varying vec4 v_color;");
  if (needsEye(features)) lines.push("uniform mat4 u_modelview;", "varying float v_eyeDepth;");
  if (lit(features)) lines.push("attribute vec3 a_normal;", "uniform mat3 u_normalMatrix;");
  if (features.perPixel && lit(features))
    lines.push("varying vec3 v_eyePosition;", "varying vec3 v_eyeNormal;");
  if (perVertex) {
    lines.push(...lightUniforms(features), ...lightingFunction(features));
    if (features.twoSided) lines.push("varying vec4 v_backColor;");
  }
  for (const { unit } of features.textures)
    lines.push(`attribute vec2 a_texCoord${unit};`, `varying vec2 v_texCoord${unit};`);
  lines.push("void main() {", "  gl_Position = u_modelviewProjection * a_position;");
  if (needsEye(features))
    lines.push("  vec4 eye = u_modelview * a_position;", "  v_eyeDepth = eye.z;");
  lines.push(`  vec4 base = ${colorSource(features)};`, "  v_color = base;");
  if (lit(features)) lines.push("  vec3 normal = normalize(u_normalMatrix * a_normal);");
  if (features.perPixel && lit(features))
    lines.push("  v_eyePosition = eye.xyz / eye.w;", "  v_eyeNormal = normal;");
  if (perVertex) {
    const [ambient, diffuse] = features.colorMaterial
      ? ["base", "base"]
      : ["u_materialAmbient", "u_materialDiffuse"];
    lines.push(
      `  v_color = lighting(eye.xyz / eye.w, normal, ${ambient}, ${diffuse});`,
      ...(features.twoSided
        ? [`  v_backColor = lighting(eye.xyz / eye.w, -normal, ${ambient}, ${diffuse});`]
        : []),
    );
  }
  for (const { unit } of features.textures) lines.push(`  v_texCoord${unit} = a_texCoord${unit};`);
  lines.push("}");
  return lines;
}
const FOG_FACTOR: Record<number, string> = {
  [FogMode.Exp]: "exp(-u_fogParameters.x * depth)",
  [FogMode.Exp2]: "exp(-(u_fogParameters.x * depth) * (u_fogParameters.x * depth))",
  [FogMode.Linear]: "(u_fogParameters.z - depth) / (u_fogParameters.z - u_fogParameters.y)",
};
/** How a texture combines with the color so far, by GLKTextureEnvMode. */
export const ENVIRONMENT: Record<number, (texel: string) => string> = {
  [TextureEnvMode.Replace]: (texel) => `  color = ${texel};`,
  [TextureEnvMode.Modulate]: (texel) => `  color *= ${texel};`,
  [TextureEnvMode.Decal]: (texel) =>
    `  color = vec4(mix(color.rgb, ${texel}.rgb, ${texel}.a), color.a);`,
};
export function fragmentSource(features: Features): string[] {
  const lines = [...FRAGMENT_PRECISION, "varying vec4 v_color;"];
  if (needsEye(features)) lines.push("varying float v_eyeDepth;");
  if (features.perPixel && lit(features))
    lines.push(
      "varying vec3 v_eyePosition;",
      "varying vec3 v_eyeNormal;",
      ...lightUniforms(features),
      ...lightingFunction(features),
    );
  if (lit(features) && !features.perPixel && features.twoSided)
    lines.push("varying vec4 v_backColor;");
  for (const { unit } of features.textures)
    lines.push(`varying vec2 v_texCoord${unit};`, `uniform sampler2D u_texture${unit};`);
  if (features.fog !== undefined)
    lines.push("uniform vec4 u_fogColor;", "uniform vec3 u_fogParameters;");
  lines.push("void main() {");
  if (features.perPixel && lit(features)) {
    const [ambient, diffuse] = materialColors(features);
    const normal = features.twoSided
      ? "(gl_FrontFacing ? v_eyeNormal : -v_eyeNormal)"
      : "v_eyeNormal";
    lines.push(
      `  vec4 color = lighting(v_eyePosition, normalize(${normal}), ${ambient}, ${diffuse});`,
    );
  } else if (lit(features) && features.twoSided) {
    lines.push("  vec4 color = gl_FrontFacing ? v_color : v_backColor;");
  } else {
    lines.push("  vec4 color = v_color;");
  }
  for (const { unit, mode } of features.textures) {
    const texel = `texel${unit}`;
    lines.push(`  vec4 ${texel} = texture2D(u_texture${unit}, v_texCoord${unit});`);
    lines.push(ENVIRONMENT[mode]?.(texel) ?? ENVIRONMENT[TextureEnvMode.Modulate]?.(texel) ?? "");
  }
  if (features.fog !== undefined) {
    lines.push(
      "  float depth = abs(v_eyeDepth);",
      `  float fogFactor = clamp(${FOG_FACTOR[features.fog] ?? FOG_FACTOR[FogMode.Exp]}, 0.0, 1.0);`,
      "  color.rgb = mix(u_fogColor.rgb, color.rgb, fogFactor);",
    );
  }
  lines.push("  gl_FragColor = color;", "}");
  return lines;
}
