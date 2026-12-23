import { GL } from "./host";
import { LIGHT_COUNT, type Light, type Lighting } from "./lighting";
import { normalMatrix } from "./matrix";

/** vec4 uniforms per light and for the material, in upload order. */
const LIGHT_VECTORS = 6;
const MATERIAL_VECTORS = 5;
const HALF_TURN_DEGREES = 180;
const RADIANS_PER_DEGREE = Math.PI / HALF_TURN_DEGREES;

/** The lighting a draw uses, or null when GL_LIGHTING is disabled. */
export interface LightingDraw {
  readonly lights: readonly Light[];
  readonly lighting: Lighting;
  readonly normalize: boolean;
  readonly colorMaterial: boolean;
}
export function lightingDraw(
  lighting: Lighting,
  capabilities: ReadonlySet<number>,
): LightingDraw | null {
  if (!capabilities.has(GL.Lighting)) return null;
  return {
    lights: lighting.lights.filter((_, index) => capabilities.has(GL.Light0 + index)),
    lighting,
    normalize: capabilities.has(GL.Normalize) || capabilities.has(GL.RescaleNormal),
    colorMaterial: capabilities.has(GL.ColorMaterial),
  };
}
export const isLight = (capability: number): boolean =>
  capability >= GL.Light0 && capability < GL.Light0 + LIGHT_COUNT;

export function lightingKey(draw: LightingDraw | null): string {
  return draw
    ? `${draw.lights.length},${draw.normalize},${draw.colorMaterial},${draw.lighting.twoSided}`
    : "";
}

/** The per-vertex lighting equation of ES 1.1 section 2.12.1, with an infinite viewer. */
export function lightingShader(
  draw: LightingDraw | null,
  normal = "uNormalMatrix * aNormal",
): {
  vertex: string;
  main: string;
  varying: string;
  fragment: string;
} {
  if (!draw)
    return { vertex: "", main: "vColor = clamp(aColor, 0.0, 1.0);", varying: "", fragment: "" };
  const { length } = draw.lights,
    back = draw.lighting.twoSided;
  const loop = `
 for (int i = 0; i < ${length}; i++) {
  vec4 position = uLights[i * ${LIGHT_VECTORS} + 3];
  vec4 spot = uLights[i * ${LIGHT_VECTORS} + 4];
  vec4 factors = uLights[i * ${LIGHT_VECTORS} + 5];
  vec3 toLight = position.w == 0.0 ? position.xyz : position.xyz / position.w - eye;
  float range = length(toLight);
  vec3 direction = range > 0.0 ? toLight / range : vec3(0.0);
  float strength = position.w == 0.0
   ? 1.0 : 1.0 / (factors.x + range * (factors.y + range * factors.z));
  if (spot.w > -1.0) {
   float facing = dot(-direction, normalize(spot.xyz));
   strength *= facing < spot.w ? 0.0 : factors.w == 0.0 ? 1.0 : pow(max(facing, 0.0), factors.w);
  }
  float incidence = max(dot(normal, direction), 0.0);
  sum += strength * (ambient.rgb * uLights[i * ${LIGHT_VECTORS}].rgb
   + incidence * diffuse.rgb * uLights[i * ${LIGHT_VECTORS} + 1].rgb);
  float highlight = max(dot(normal, normalize(direction + vec3(0.0, 0.0, 1.0))), 0.0);
  if (incidence > 0.0)
   sum += strength * (uMaterial[4].x == 0.0 ? 1.0 : pow(highlight, uMaterial[4].x))
    * uMaterial[2].rgb * uLights[i * ${LIGHT_VECTORS} + 2].rgb;
 }`;
  return {
    vertex: `
attribute vec3 aNormal;
uniform mat3 uNormalMatrix;
uniform vec4 uMaterial[${MATERIAL_VECTORS}];
uniform vec4 uSceneAmbient;
${length ? `uniform vec4 uLights[${length * LIGHT_VECTORS}];` : ""}
vec4 lit(vec3 normal, vec3 eye, vec4 ambient, vec4 diffuse) {
 vec3 sum = uMaterial[3].rgb + ambient.rgb * uSceneAmbient.rgb;
 ${length ? loop : ""}
 return clamp(vec4(sum, diffuse.a), 0.0, 1.0);
}`,
    main: `vec3 normal = ${normal};
 ${draw.normalize ? "if (dot(normal, normal) > 0.0) normal = normalize(normal);" : ""}
 vec4 ambient = ${draw.colorMaterial ? "aColor" : "uMaterial[0]"};
 vec4 diffuse = ${draw.colorMaterial ? "aColor" : "uMaterial[1]"};
 vColor = lit(normal, eye.xyz, ambient, diffuse);
 ${back ? "vBackColor = lit(-normal, eye.xyz, ambient, diffuse);" : ""}`,
    varying: back ? "varying vec4 vBackColor;" : "",
    fragment: back ? "if (!gl_FrontFacing) color = clamp(vBackColor, 0.0, 1.0);" : "",
  };
}

type Context = WebGLRenderingContext | WebGL2RenderingContext;
export class LightingUniforms {
  private readonly normalMatrix: WebGLUniformLocation | null;
  private readonly material: WebGLUniformLocation | null;
  private readonly ambient: WebGLUniformLocation | null;
  private readonly lights: WebGLUniformLocation | null;
  /** What the program already holds. */
  private modelView: Float32Array | undefined;
  private uploaded = "";
  constructor(gl: Context, program: WebGLProgram) {
    this.normalMatrix = gl.getUniformLocation(program, "uNormalMatrix");
    this.material = gl.getUniformLocation(program, "uMaterial");
    this.ambient = gl.getUniformLocation(program, "uSceneAmbient");
    this.lights = gl.getUniformLocation(program, "uLights");
  }
  apply(gl: Context, { lighting, lights }: LightingDraw, modelView: Float32Array): void {
    if (this.normalMatrix && modelView !== this.modelView) {
      gl.uniformMatrix3fv(this.normalMatrix, false, normalMatrix(modelView));
      this.modelView = modelView;
    }
    const revision = `${lighting.id}.${lighting.revision}:${lights.map(({ index }) => index).join()}`;
    if (revision === this.uploaded) return;
    this.uploaded = revision;
    const { ambient, diffuse, specular, emission, shininess } = lighting.material;
    gl.uniform4fv(this.material, [
      ...[...ambient, ...diffuse, ...specular, ...emission],
      ...[shininess, 0, 0, 0],
    ]);
    gl.uniform4f(this.ambient, ...lighting.ambient);
    if (lights.length) gl.uniform4fv(this.lights, lights.flatMap(lightVectors));
  }
}
function lightVectors(light: Light): number[] {
  const [x, y, z] = light.spotDirection;
  return [
    ...[...light.ambient, ...light.diffuse, ...light.specular, ...light.position],
    ...[x, y, z, Math.cos(light.spotCutoff * RADIANS_PER_DEGREE)],
    ...[...light.attenuation, light.spotExponent],
  ];
}
