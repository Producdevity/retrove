import type { Features } from "./features";

/** GLSL for the fixed-function lighting model GLKBaseEffect reproduces; the viewer is not local. */
const VECTOR_UNIFORMS = ["position", "ambient", "diffuse", "specular"] as const;

export function lightUniforms(features: Features): string[] {
  const lines = [
    "uniform vec4 u_materialAmbient;",
    "uniform vec4 u_materialDiffuse;",
    "uniform vec4 u_materialSpecular;",
    "uniform vec4 u_materialEmissive;",
    "uniform float u_shininess;",
    "uniform vec4 u_modelAmbient;",
  ];
  for (const { index, spot } of features.lights) {
    for (const name of VECTOR_UNIFORMS) lines.push(`uniform vec4 u_light${index}_${name};`);
    lines.push(`uniform vec3 u_light${index}_attenuation;`);
    if (spot)
      lines.push(
        `uniform vec3 u_light${index}_spotDirection;`,
        `uniform vec2 u_light${index}_spot;`,
      );
  }
  return lines;
}
function lightBlock(index: number, spot: boolean): string[] {
  const light = `u_light${index}`;
  return [
    "  {",
    "    vec3 toLight;",
    "    float scale = 1.0;",
    `    if (${light}_position.w == 0.0) {`,
    `      toLight = normalize(${light}_position.xyz);`,
    "    } else {",
    `      vec3 offset = ${light}_position.xyz - position;`,
    "      float range = length(offset);",
    "      toLight = offset / range;",
    `      scale = 1.0 / (${light}_attenuation.x + ${light}_attenuation.y * range + ${light}_attenuation.z * range * range);`,
    ...(spot
      ? [
          `      float cosine = dot(-toLight, normalize(${light}_spotDirection));`,
          `      scale *= cosine >= ${light}_spot.y ? (${light}_spot.x == 0.0 ? 1.0 : pow(cosine, ${light}_spot.x)) : 0.0;`,
        ]
      : []),
    "    }",
    "    float facing = max(dot(normal, toLight), 0.0);",
    `    vec3 contribution = ${light}_ambient.rgb * ambientMaterial.rgb + facing * ${light}_diffuse.rgb * diffuseMaterial.rgb;`,
    "    if (facing > 0.0) {",
    "      vec3 halfway = normalize(toLight + vec3(0.0, 0.0, 1.0));",
    "      float shine = u_shininess == 0.0 ? 1.0 : pow(max(dot(normal, halfway), 0.0), u_shininess);",
    `      contribution += shine * ${light}_specular.rgb * u_materialSpecular.rgb;`,
    "    }",
    "    color += scale * contribution;",
    "  }",
  ];
}
export function lightingFunction(features: Features): string[] {
  return [
    "vec4 lighting(vec3 position, vec3 normal, vec4 ambientMaterial, vec4 diffuseMaterial) {",
    "  vec3 color = u_materialEmissive.rgb + u_modelAmbient.rgb * ambientMaterial.rgb;",
    ...features.lights.flatMap(({ index, spot }) => lightBlock(index, spot)),
    "  return vec4(clamp(color, 0.0, 1.0), diffuseMaterial.a);",
    "}",
  ];
}
